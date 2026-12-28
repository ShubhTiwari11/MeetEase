import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';

let mongo: MongoMemoryServer;
let app: Express;

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const unique = () => `${Date.now()}${Math.floor(Math.random() * 10_000)}`;

const VOCAB = ['launch', 'pricing', 'friday', 'email', 'monday', 'hiring', 'budget', 'billing'];

function fakeEmbedding(text: string): number[] {
  const lower = text.toLowerCase();
  // Small bias keeps unrelated texts comparable and deterministic.
  return VOCAB.map((word) => (lower.includes(word) ? 1 : 0.01));
}

function fakeEmbeddings(onDocuments?: () => void) {
  return {
    embedDocuments: async (texts: string[]) => {
      onDocuments?.();
      return texts.map(fakeEmbedding);
    },
    embedQuery: async (text: string) => fakeEmbedding(text),
  };
}

const baseSegments = [
  {
    id: 'seg-launch',
    speaker: 'Priya',
    startTime: 0,
    endTime: 5,
    text: 'We decided to launch the pricing page on Friday.',
  },
  {
    id: 'seg-email',
    speaker: 'Ravi',
    startTime: 10,
    endTime: 15,
    text: 'Ravi will update the launch email by Monday.',
  },
  {
    id: 'seg-budget',
    speaker: 'Elena',
    startTime: 20,
    endTime: 25,
    text: 'The hiring budget is five lakh rupees.',
  },
];

describe('LangChain.js RAG', () => {
  beforeAll(async () => {
    process.env.LLM_PROVIDER = 'heuristic';
    process.env.GEMINI_API_KEY = '';
    process.env.STT_PROVIDER = 'openai';
    process.env.OPENAI_API_KEY = '';
    process.env.EMAIL_PROVIDER = 'smtp';
    process.env.SMTP_HOST = '';
    mongo = await MongoMemoryServer.create({ instance: { dbName: 'meetease_rag_test' } });
    await mongoose.connect(mongo.getUri(), { dbName: 'meetease_rag_test' });
    const { createApp } = await import('../app');
    app = createApp();
  }, 120_000);

  afterAll(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    await mongo.stop();
  });

  async function register(name: string) {
    const email = `rag-${unique()}@example.com`;
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name, email, password: 'Password123!' })
      .expect(201);
    return { token: res.body.data.accessToken as string, user: res.body.data.user };
  }

  it('splits transcript segments into overlapping chunks with citation metadata', async () => {
    const rag = await import('../services/ai/rag.service');
    const text =
      'The launch checklist covers pricing approvals, customer emails, and billing checks. '.repeat(
        8,
      );
    const chunks = await rag.splitTranscriptForRag(
      [{ id: 'long-1', speaker: 'Priya', startTime: 12, endTime: 40, text: text.trim() }],
      { chunkSize: 200, chunkOverlap: 60 },
    );

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.segmentId === 'long-1')).toBe(true);
    expect(chunks.every((chunk) => chunk.speaker === 'Priya' && chunk.startTime === 12)).toBe(true);
    expect(chunks[0]!.text).toContain('[0:12] Priya:');
    expect(new Set(chunks.map((chunk) => chunk.chunkIndex)).size).toBe(chunks.length);
    const hasOverlap = chunks.some((chunk, index) => {
      if (index === 0) return false;
      const previous = chunks[index - 1]!.text;
      const tail = previous.slice(-24);
      return chunk.text.includes(tail.slice(-12));
    });
    expect(hasOverlap).toBe(true);
  });

  it('persists embeddings, caches the index, and retrieves the most relevant chunk', async () => {
    const rag = await import('../services/ai/rag.service');
    const { MeetingRagChunk } = await import('../models/MeetingRagChunk');
    const meetingId = new mongoose.Types.ObjectId();
    let embeddingCalls = 0;
    const embeddings = fakeEmbeddings(() => {
      embeddingCalls += 1;
    });
    const deps = { embeddings, dimensions: VOCAB.length, chunkSize: 200, chunkOverlap: 30 };

    await rag.indexMeetingTranscript(String(meetingId), baseSegments, deps);
    expect(embeddingCalls).toBe(1);
    expect(await MeetingRagChunk.countDocuments({ meetingId })).toBe(baseSegments.length);

    const retrieved = await rag.retrieveMeetingChunks(
      String(meetingId),
      baseSegments,
      'When is the pricing launch?',
      { ...deps, topK: 2 },
    );
    expect(retrieved).toHaveLength(2);
    expect(retrieved[0]!.chunk.segmentId).toBe('seg-launch');
    expect(retrieved[0]!.chunk.startTime).toBe(0);
    expect(retrieved[0]!.score).toBeGreaterThan(retrieved[1]!.score);
    // The persisted index is reused for an unchanged transcript.
    expect(embeddingCalls).toBe(1);

    // Editing the transcript invalidates and rebuilds the index.
    const edited = baseSegments.map((segment) =>
      segment.id === 'seg-budget'
        ? { ...segment, text: 'The billing budget is approved.' }
        : segment,
    );
    const rebuilt = await rag.retrieveMeetingChunks(
      String(meetingId),
      edited,
      'What is the billing budget?',
      { ...deps, topK: 1 },
    );
    expect(embeddingCalls).toBe(2);
    expect(rebuilt[0]!.chunk.segmentId).toBe('seg-budget');
    expect(rebuilt[0]!.chunk.text).toContain('billing budget');
    expect(await MeetingRagChunk.countDocuments({ meetingId })).toBe(edited.length);
  });

  it('returns a grounded answer with verified citations for a supported question', async () => {
    const rag = await import('../services/ai/rag.service');
    const meetingId = new mongoose.Types.ObjectId();
    let capturedPrompt = '';
    const result = await rag.answerMeetingQuestionWithRag(
      {
        meetingId: String(meetingId),
        meetingTitle: 'Launch Review',
        question: 'When will the pricing page launch?',
        segments: baseSegments,
        askerName: 'Asha',
      },
      {
        embeddings: fakeEmbeddings(),
        dimensions: VOCAB.length,
        chunkSize: 200,
        chunkOverlap: 30,
        invokeChat: async (input) => {
          capturedPrompt = `${input.askerName}\n${input.context}`;
          return JSON.stringify({
            answer: 'The pricing page launches on Friday.',
            citations: [
              {
                segmentId: 'seg-launch',
                timestamp: 0,
                speaker: 'Priya',
                quote: 'We decided to launch the pricing page on Friday.',
              },
            ],
          });
        },
      },
    );

    expect(result).not.toBeNull();
    expect(result!.answer).toBe('The pricing page launches on Friday.');
    expect(result!.citations).toEqual([
      expect.objectContaining({
        segmentId: 'seg-launch',
        timestamp: 0,
        speaker: 'Priya',
        meetingId: String(meetingId),
        meetingTitle: 'Launch Review',
      }),
    ]);
    expect(capturedPrompt).toContain('Asha');
    expect(capturedPrompt).toContain('segmentId: seg-launch');
  });

  it('explicitly says when the transcript does not contain the answer and rejects uncited claims', async () => {
    const rag = await import('../services/ai/rag.service');
    const meetingId = new mongoose.Types.ObjectId();
    const baseDeps = {
      embeddings: fakeEmbeddings(),
      dimensions: VOCAB.length,
      chunkSize: 200,
      chunkOverlap: 30,
    };
    const ask = (raw: string) =>
      rag.answerMeetingQuestionWithRag(
        {
          meetingId: String(meetingId),
          question: 'What did we decide about the catering menu?',
          segments: baseSegments,
        },
        { ...baseDeps, invokeChat: async () => raw },
      );

    const explicitNotFound = await ask(
      JSON.stringify({
        answer: "I couldn't find that in this meeting's transcript.",
        citations: [],
      }),
    );
    expect(explicitNotFound!.answer).toBe(rag.RAG_NOT_FOUND_ANSWER);
    expect(explicitNotFound!.citations).toEqual([]);

    const hallucinated = await ask(
      JSON.stringify({ answer: 'The team chose a taco menu.', citations: [] }),
    );
    expect(hallucinated!.answer).toBe(rag.RAG_NOT_FOUND_ANSWER);
    expect(hallucinated!.citations).toEqual([]);

    const unretrievedCitation = await ask(
      JSON.stringify({
        answer: 'The team chose a taco menu.',
        citations: [
          { segmentId: 'not-in-context', timestamp: 4, speaker: 'Someone', quote: 'tacos' },
        ],
      }),
    );
    expect(unretrievedCitation!.answer).toBe(rag.RAG_NOT_FOUND_ANSWER);
    expect(unretrievedCitation!.citations).toEqual([]);
  });

  it('enforces JWT meeting ownership and rejects empty transcripts', async () => {
    const owner = await register('Owner RAG');
    const other = await register('Other RAG');
    const created = await request(app)
      .post('/api/meetings')
      .set(auth(owner.token))
      .send({ title: 'RAG Access Check' })
      .expect(201);
    const meetingId = created.body.data.meeting._id as string;

    await request(app)
      .post(`/api/meetings/${meetingId}/ai/chat`)
      .set(auth(owner.token))
      .send({ message: 'What was decided?' })
      .expect(422);

    const unauthenticated = await request(app)
      .post(`/api/meetings/${meetingId}/ai/chat`)
      .send({ message: 'What was decided?' })
      .expect(401);
    expect(unauthenticated.body.success).toBe(false);

    await request(app)
      .post(`/api/meetings/${meetingId}/ai/chat`)
      .set(auth(other.token))
      .send({ message: 'What was decided?' })
      .expect(404);

    await request(app).get(`/api/meetings/${meetingId}/ai/chat`).set(auth(other.token)).expect(404);

    const { persistSegment } = await import('../services/transcript.service');
    await persistSegment({
      meetingId,
      speakerId: 'mic-0',
      text: 'We decided to launch the pricing page on Friday.',
      startTime: 0,
      endTime: 5,
      source: 'mic',
      segmentKey: 'rag-1',
    });

    const ownerAsk = await request(app)
      .post(`/api/meetings/${meetingId}/ai/chat`)
      .set(auth(owner.token))
      .send({ message: 'When is the pricing launch?' })
      .expect(200);
    expect(ownerAsk.body.data.message.content.length).toBeGreaterThan(10);
    expect(ownerAsk.body.data.message.citations.length).toBeGreaterThan(0);

    await request(app)
      .post(`/api/meetings/${meetingId}/ai/chat`)
      .set(auth(other.token))
      .send({ message: 'When is the pricing launch?' })
      .expect(404);

    const health = await request(app).get('/api/health').expect(200);
    expect(health.body.data.features.rag).toEqual(
      expect.objectContaining({
        framework: 'langchain.js',
        embeddingModel: 'gemini-embedding-001',
        vectorStore: 'mongodb',
        splitter: 'RecursiveCharacterTextSplitter',
      }),
    );
  });
});
