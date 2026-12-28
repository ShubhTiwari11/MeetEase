import crypto from 'node:crypto';
import type { Embeddings } from '@langchain/core/embeddings';
import { SystemMessage } from '@langchain/core/messages';
import { StringOutputParser } from '@langchain/core/output_parsers';
import { ChatPromptTemplate } from '@langchain/core/prompts';
import { ChatGoogleGenerativeAI, GoogleGenerativeAIEmbeddings } from '@langchain/google-genai';
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import { env } from '../../config/env';
import { MeetingRagChunk } from '../../models/MeetingRagChunk';
import { HttpError } from '../../utils/httpError';
import { logger } from '../../utils/logger';
import { formatTimestamp } from '../../utils/text';
import { RAG_CHAT_SYSTEM } from './prompts';
import type { AnalysisSegment, ChatAnswer, ChatCitation } from './types';

export const RAG_NOT_FOUND_ANSWER = "I couldn't find that in this meeting's transcript.";

export interface RagChunkInput {
  chunkIndex: number;
  segmentId: string;
  speaker: string;
  startTime: number;
  endTime: number;
  text: string;
  quote: string;
}

export interface RagStoredChunk extends RagChunkInput {
  meetingId: string;
  embedding: number[];
  embeddingModel: string;
  dimensions: number;
  transcriptHash: string;
}

export interface RagRetrievedChunk {
  chunk: RagStoredChunk;
  score: number;
}

export interface RagChatInput {
  meetingId: string;
  meetingTitle?: string;
  question: string;
  segments: AnalysisSegment[];
  history?: { role: 'user' | 'assistant'; content: string }[];
  askerName?: string;
}

export interface RagChatDeps {
  embeddings?: Pick<Embeddings, 'embedDocuments' | 'embedQuery'>;
  invokeChat?: (input: {
    context: string;
    history: string;
    question: string;
    askerName: string;
  }) => Promise<string>;
  chunkSize?: number;
  chunkOverlap?: number;
  topK?: number;
  dimensions?: number;
}

export interface RagAnswerResult extends ChatAnswer {
  model: string;
  embeddingModel: string;
  retrievedChunks: number;
}

const FALLBACK_CHAT_MODELS = [
  'gemini-flash-lite-latest',
  'gemini-3.5-flash-lite',
  'gemini-flash-latest',
];
let defaultEmbedder: GoogleGenerativeAIEmbeddings | null = null;

function getDefaultEmbeddings(): GoogleGenerativeAIEmbeddings {
  if (!defaultEmbedder) {
    defaultEmbedder = new GoogleGenerativeAIEmbeddings({
      apiKey: env.GEMINI_API_KEY,
      model: env.GEMINI_EMBEDDING_MODEL,
      outputDimensionality: env.GEMINI_EMBEDDING_DIMENSIONS,
    });
  }
  return defaultEmbedder;
}

function embeddingModelId(dimensions?: number): string {
  return `${env.GEMINI_EMBEDDING_MODEL}:${dimensions ?? env.GEMINI_EMBEDDING_DIMENSIONS}`;
}

export function isRagConfigured(deps?: RagChatDeps): boolean {
  return Boolean((deps?.embeddings && deps?.invokeChat) || env.ragConfigured);
}

export function ragStatus() {
  return {
    configured: env.ragConfigured,
    framework: 'langchain.js',
    provider: 'gemini',
    embeddingModel: env.GEMINI_EMBEDDING_MODEL,
    dimensions: env.GEMINI_EMBEDDING_DIMENSIONS,
    vectorStore: 'mongodb',
    splitter: 'RecursiveCharacterTextSplitter',
    chunkSize: env.RAG_CHUNK_SIZE,
    chunkOverlap: env.RAG_CHUNK_OVERLAP,
    topK: env.RAG_TOP_K,
  };
}

export function transcriptHash(segments: AnalysisSegment[]): string {
  const payload = [...segments]
    .sort((a, b) => a.startTime - b.startTime)
    .map((segment) => [
      segment.id || '',
      Math.round(segment.startTime),
      Math.round(segment.endTime),
      segment.speaker,
      segment.text,
    ]);
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 32);
}

/** Splits formatted transcript segments into overlapping LangChain Documents. */
export async function splitTranscriptForRag(
  segments: AnalysisSegment[],
  options: { chunkSize?: number; chunkOverlap?: number } = {},
): Promise<RagChunkInput[]> {
  const ordered = [...segments].sort((a, b) => a.startTime - b.startTime);
  const chunkSize = Math.max(200, options.chunkSize ?? env.RAG_CHUNK_SIZE);
  const requestedOverlap = Math.max(0, options.chunkOverlap ?? env.RAG_CHUNK_OVERLAP);
  const chunkOverlap = Math.min(requestedOverlap, chunkSize - 1);
  const splitter = new RecursiveCharacterTextSplitter({
    chunkSize,
    chunkOverlap,
    separators: ['\n\n', '\n', '. ', '! ', '? ', '; ', ', ', ' ', ''],
  });

  const chunks: RagChunkInput[] = [];
  for (const [index, segment] of ordered.entries()) {
    const quote = segment.text.trim().slice(0, 19_000);
    if (!quote) continue;
    const segmentId = segment.id || `segment-${index}`;
    const content = `[${formatTimestamp(segment.startTime)}] ${segment.speaker}: ${quote}`;
    const documents = await splitter.createDocuments(
      [content],
      [
        {
          segmentId,
          speaker: segment.speaker,
          startTime: Math.round(segment.startTime),
          endTime: Math.round(segment.endTime),
          quote,
        },
      ],
    );
    for (const document of documents) {
      const text = document.pageContent.trim();
      if (!text) continue;
      chunks.push({
        chunkIndex: chunks.length,
        segmentId,
        speaker: segment.speaker,
        startTime: Math.round(segment.startTime),
        endTime: Math.round(segment.endTime),
        text,
        quote,
      });
    }
  }
  return chunks;
}

export function cosineSimilarity(left: number[], right: number[]): number {
  if (!left.length || left.length !== right.length) return Number.NaN;
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]!;
    const b = right[index]!;
    dot += a * b;
    leftNorm += a * a;
    rightNorm += b * b;
  }
  if (!leftNorm || !rightNorm) return Number.NaN;
  return dot / Math.sqrt(leftNorm * rightNorm);
}

export function rankRagChunks<T extends { embedding: number[] }>(
  queryEmbedding: number[],
  chunks: T[],
  topK = env.RAG_TOP_K,
): { chunk: T; score: number }[] {
  return chunks
    .map((chunk) => ({ chunk, score: cosineSimilarity(queryEmbedding, chunk.embedding) }))
    .filter((entry) => Number.isFinite(entry.score))
    .sort((left, right) => right.score - left.score)
    .slice(0, Math.max(1, topK));
}

/**
 * Builds (or reuses) the persisted vector index for a meeting transcript.
 * Old embeddings are replaced whenever the transcript text, speakers or order change.
 */
export async function indexMeetingTranscript(
  meetingId: string,
  segments: AnalysisSegment[],
  deps: RagChatDeps = {},
): Promise<RagStoredChunk[]> {
  if (!segments.length) return [];
  const embedder = deps.embeddings ?? getDefaultEmbeddings();
  const dimensions = deps.dimensions ?? env.GEMINI_EMBEDDING_DIMENSIONS;
  const modelId = embeddingModelId(dimensions);
  const hash = transcriptHash(segments);

  const existing = await MeetingRagChunk.find({
    meetingId,
    transcriptHash: hash,
    embeddingModel: modelId,
    dimensions,
  })
    .sort({ chunkIndex: 1 })
    .lean();
  if (existing.length) {
    return existing.map((chunk) => ({
      meetingId: String(chunk.meetingId),
      chunkIndex: chunk.chunkIndex,
      segmentId: chunk.segmentId,
      speaker: chunk.speaker,
      startTime: chunk.startTime,
      endTime: chunk.endTime,
      text: chunk.text,
      quote: chunk.quote,
      embedding: chunk.embedding,
      embeddingModel: chunk.embeddingModel,
      dimensions: chunk.dimensions,
      transcriptHash: chunk.transcriptHash,
    }));
  }

  const chunks = await splitTranscriptForRag(segments, {
    chunkSize: deps.chunkSize,
    chunkOverlap: deps.chunkOverlap,
  });
  if (!chunks.length) return [];

  const vectors = await embedder.embedDocuments(chunks.map((chunk) => chunk.text));
  if (!Array.isArray(vectors) || vectors.length !== chunks.length) {
    throw new Error('Embedding provider returned an unexpected number of vectors.');
  }
  if (vectors.some((vector) => !Array.isArray(vector) || vector.length !== dimensions)) {
    throw new Error(
      `Embedding provider returned vectors with unexpected dimensions (expected ${dimensions}).`,
    );
  }

  const records: RagStoredChunk[] = chunks.map((chunk, index) => ({
    ...chunk,
    meetingId,
    embedding: vectors[index]!,
    embeddingModel: modelId,
    dimensions,
    transcriptHash: hash,
  }));

  await MeetingRagChunk.deleteMany({ meetingId });
  await MeetingRagChunk.insertMany(records);
  return records;
}

export async function retrieveMeetingChunks(
  meetingId: string,
  segments: AnalysisSegment[],
  query: string,
  deps: RagChatDeps = {},
): Promise<RagRetrievedChunk[]> {
  const embedder = deps.embeddings ?? getDefaultEmbeddings();
  const indexed = await indexMeetingTranscript(meetingId, segments, deps);
  if (!indexed.length) return [];
  const queryEmbedding = await embedder.embedQuery(query);
  const ranked = rankRagChunks(queryEmbedding, indexed, deps.topK ?? env.RAG_TOP_K);
  return ranked.map((entry) => ({ chunk: entry.chunk, score: entry.score }));
}

function formatRagContext(retrieved: RagRetrievedChunk[]): string {
  return retrieved
    .map(
      ({ chunk }) =>
        `[segmentId: ${chunk.segmentId}] [timestamp: ${chunk.startTime}] [speaker: ${chunk.speaker}]\n${chunk.text}`,
    )
    .join('\n---\n');
}

function formatHistory(history: RagChatInput['history']): string {
  const lines = (history || [])
    .slice(-6)
    .map((message) => `${message.role.toUpperCase()}: ${message.content}`);
  return lines.length ? lines.join('\n') : '(none)';
}

function parseJson<T = unknown>(raw: string): T {
  let text = raw.trim();
  text = text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  const firstBrace = text.search(/[{[]/);
  const lastBrace = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    text = text.slice(firstBrace, lastBrace + 1);
  }
  return JSON.parse(text) as T;
}

function normalizeForQuoteMatch(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function looksLikeNoAnswer(answer: string): boolean {
  return /\b(couldn'?t|could not|can'?t|cannot|unable to|didn'?t|does not|doesn'?t|do not|isn'?t|not mentioned|no information|no mention|no details?|no evidence|not found|not discussed|not stated|not available|not in the transcript|not enough information)\b/i.test(
    answer,
  );
}

/** Converts model citations into verified citations from retrieved segments only. */
export function groundRagAnswer(
  raw: string,
  retrieved: RagRetrievedChunk[],
  extra: { meetingId?: string; meetingTitle?: string } = {},
): ChatAnswer {
  const parsed = parseJson<any>(raw);
  const answer = typeof parsed?.answer === 'string' ? parsed.answer.trim() : '';
  if (!answer) throw new Error('RAG model returned an empty answer.');

  const segments = new Map<string, AnalysisSegment & { quote: string }>();
  for (const { chunk } of retrieved) {
    const existing = segments.get(chunk.segmentId);
    if (!existing) {
      segments.set(chunk.segmentId, {
        id: chunk.segmentId,
        speaker: chunk.speaker,
        startTime: chunk.startTime,
        endTime: chunk.endTime,
        text: chunk.quote,
        quote: chunk.quote,
      });
    }
  }

  const citations: ChatCitation[] = [];
  const rawCitations = Array.isArray(parsed?.citations) ? parsed.citations : [];
  for (const rawCitation of rawCitations) {
    const id = typeof rawCitation?.segmentId === 'string' ? rawCitation.segmentId.trim() : '';
    let segment = id ? segments.get(id) : undefined;
    if (!segment && typeof rawCitation?.timestamp === 'number') {
      segment = [...segments.values()].find(
        (candidate) => Math.abs(candidate.startTime - rawCitation.timestamp) <= 2.5,
      );
    }
    if (!segment || !segment.id) continue;

    let quote =
      typeof rawCitation?.quote === 'string' ? rawCitation.quote.trim().slice(0, 500) : '';
    const normalizedQuote = normalizeForQuoteMatch(quote);
    const normalizedSegment = normalizeForQuoteMatch(segment.quote);
    if (!quote || (normalizedQuote && !normalizedSegment.includes(normalizedQuote))) {
      quote = segment.quote.slice(0, 300);
    }
    if (citations.some((citation) => citation.segmentId === segment!.id)) continue;
    citations.push({
      segmentId: segment.id,
      timestamp: Math.round(segment.startTime),
      speaker: segment.speaker,
      quote,
      ...extra,
    });
    if (citations.length >= 6) break;
  }

  if (looksLikeNoAnswer(answer) || citations.length === 0) {
    return { answer: RAG_NOT_FOUND_ANSWER, citations: [] };
  }
  return { answer, citations };
}

async function defaultInvokeChat(input: {
  context: string;
  history: string;
  question: string;
  askerName: string;
}): Promise<string> {
  const prompt = ChatPromptTemplate.fromMessages([
    new SystemMessage(RAG_CHAT_SYSTEM),
    [
      'human',
      `ASKER: {askerName}

RETRIEVED TRANSCRIPT EXCERPTS:
{context}

CONVERSATION SO FAR:
{history}

QUESTION: {question}`,
    ],
  ]);
  const models = [...new Set([env.GEMINI_MODEL, ...FALLBACK_CHAT_MODELS])].filter(Boolean);
  let lastError: unknown;
  for (const model of models) {
    try {
      const chatModel = new ChatGoogleGenerativeAI({
        model,
        apiKey: env.GEMINI_API_KEY,
        temperature: 0.1,
        maxOutputTokens: 1200,
        json: true,
      });
      const chain = prompt.pipe(chatModel).pipe(new StringOutputParser());
      return await chain.invoke(input);
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      const authError = /\b(401|403)\b|api key|invalid key|permission/i.test(message);
      if (authError || model === models[models.length - 1]) throw error;
      logger.warn(`RAG chat model ${model} failed; trying a fallback model`);
    }
  }
  throw lastError;
}

export async function answerMeetingQuestionWithRag(
  input: RagChatInput,
  deps: RagChatDeps = {},
): Promise<RagAnswerResult | null> {
  if (!isRagConfigured(deps)) return null;
  if (!input.segments.length) {
    throw new HttpError(422, 'This meeting does not have a transcript yet.', 'NO_TRANSCRIPT');
  }

  const retrieved = await retrieveMeetingChunks(
    input.meetingId,
    input.segments,
    input.question,
    deps,
  );
  const embeddingModel = embeddingModelId(deps.dimensions ?? env.GEMINI_EMBEDDING_DIMENSIONS);
  if (!retrieved.length) {
    return {
      answer: RAG_NOT_FOUND_ANSWER,
      citations: [],
      model: `${env.GEMINI_MODEL} + ${embeddingModel}`,
      embeddingModel,
      retrievedChunks: 0,
    };
  }

  const invokeChat = deps.invokeChat ?? defaultInvokeChat;
  const raw = await invokeChat({
    context: formatRagContext(retrieved),
    history: formatHistory(input.history),
    question: input.question,
    askerName: input.askerName || 'the signed-in user',
  });
  const grounded = groundRagAnswer(raw, retrieved, {
    meetingId: input.meetingId,
    meetingTitle: input.meetingTitle,
  });
  return {
    ...grounded,
    model: `${env.GEMINI_MODEL} + ${embeddingModel}`,
    embeddingModel,
    retrievedChunks: retrieved.length,
  };
}
