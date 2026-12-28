import dotenv from 'dotenv';
import { z } from 'zod';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

if (process.env.NODE_ENV !== 'production' && process.env.RENDER !== 'true') dotenv.config();
const isProduction = process.env.NODE_ENV === 'production';
const isRender = process.env.RENDER === 'true';

function httpOrigin(value: string): string | undefined {
  try {
    const url = new URL(value.trim());
    if (
      ['https:', 'http:'].includes(url.protocol) &&
      !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash
    ) return url.origin;
  } catch {
    // Configuration errors report the variable name, never its value.
  }
}

const bool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : v === 'true' || v === '1'));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().max(65535).default(4000),
  FRONTEND_URL: z.string().trim().default(process.env.RENDER_EXTERNAL_URL || 'http://localhost:5173'),
  CORS_ORIGINS: z.string().optional(),
  SERVE_FRONTEND: bool(isProduction),
  MONGODB_URI: z.string().trim().optional(),
  MONGODB_DB_NAME: z.string().trim().min(1).optional(),

  ACCESS_TOKEN_SECRET: z.string().optional(),
  REFRESH_TOKEN_SECRET: z.string().optional(),
  ACCESS_TOKEN_TTL: z.string().default('20m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  ENABLE_DEV_TOKENS: bool(!isProduction),
  TRUST_PROXY: bool(isRender),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? undefined : v === 'true' || v === '1')),

  STORAGE_DRIVER: z.enum(['local']).default('local'),
  STORAGE_DIR: z.string().default('uploads'),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(250),
  AUDIO_RETENTION_DAYS: z.coerce.number().int().nonnegative().default(30),

  // Speech-to-text. Server-side only — there is deliberately no browser
  // SpeechRecognition fallback in this app.
  STT_PROVIDER: z.enum(['openai', 'groq', 'whisper', 'deepgram', 'mock']).default(isRender ? 'groq' : 'openai'),
  ALLOW_MOCK_TRANSCRIPTION: bool(true),

  // Groq uses the same timestamped WAV API format as OpenAI Whisper.
  GROQ_API_KEY: z.string().trim().optional(),
  GROQ_TRANSCRIPTION_MODEL: z.enum(['whisper-large-v3-turbo', 'whisper-large-v3']).default('whisper-large-v3-turbo'),
  GROQ_TIMEOUT_MS: z.coerce.number().int().min(1000).max(20_000).default(10_000),
  GROQ_STT_CHUNK_SECONDS: z.coerce.number().min(15).max(30).default(15),
  GROQ_STT_LANGUAGE: z.string().trim().optional(),

  // OpenAI transcription (primary server-side STT; key stays server-side only)
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_BASE_URL: z.string().default('https://api.openai.com/v1'),
  // `whisper-1` returns segment timestamps via verbose_json. gpt-4o-transcribe
  // models are supported but only return plain text (one segment per chunk).
  OPENAI_TRANSCRIPTION_MODEL: z.string().default('whisper-1'),
  OPENAI_TIMEOUT_MS: z.coerce.number().int().positive().default(60000),
  OPENAI_STT_CHUNK_SECONDS: z.coerce.number().positive().default(8),
  OPENAI_STT_MAX_BUFFER_SECONDS: z.coerce.number().int().positive().default(120),
  // Leave empty to auto-detect language per chunk (needed for English/Hindi and
  // mixed-language meetings). Set e.g. "en" to force a language.
  OPENAI_STT_LANGUAGE: z.string().optional(),
  // Optional vocabulary/context hint for the transcription model (names,
  // product terms, Indian-English workplace jargon). Kept configurable rather
  // than hardcoded so deployments can supply their own glossary.
  STT_PROMPT: z.string().optional(),

  // Local whisper.cpp (free, on-device fallback)
  WHISPER_CLI_PATH: z.string().default('whisper-cli'),
  WHISPER_MODEL_PATH: z.string().default('models/ggml-small.en.bin'),
  // Silero VAD (ggml) used to skip silence/keyboard noise and keep timestamps
  // aligned to the original audio. Disable with WHISPER_USE_VAD=false.
  WHISPER_USE_VAD: bool(true),
  WHISPER_VAD_CLI_PATH: z.string().default('whisper-vad-speech-segments'),
  WHISPER_VAD_MODEL_PATH: z.string().default('models/ggml-silero-v6.2.0.bin'),
  WHISPER_VAD_THRESHOLD: z.coerce.number().min(0.05).max(0.95).default(0.5),
  WHISPER_VAD_MIN_SILENCE_MS: z.coerce.number().int().min(0).max(5000).default(500),
  WHISPER_VAD_PAD_MS: z.coerce.number().int().min(0).max(1000).default(300),
  WHISPER_LANGUAGE: z.string().default('en'),
  WHISPER_THREADS: z.coerce.number().int().min(1).max(16).default(4),
  // Finalised chunks stay long enough for Whisper to keep names and deadlines
  // in context (5s chunks split names and misheard "Neha" as "The NEAR").
  // Interim text is emitted from the growing buffer every
  // WHISPER_PARTIAL_SECONDS so the UI updates within ~2–3s; final chunks are
  // committed at a quiet pause near WHISPER_CHUNK_SECONDS and never overlap
  // the previous chunk.
  WHISPER_CHUNK_SECONDS: z.coerce.number().min(3).max(30).default(12),
  WHISPER_PARTIAL_SECONDS: z.coerce.number().min(0).max(10).default(2),
  WHISPER_PARTIAL_TIMEOUT_MS: z.coerce.number().int().positive().default(12000),
  WHISPER_TIMEOUT_MS: z.coerce.number().int().positive().default(120000),
  WHISPER_MAX_BUFFER_SECONDS: z.coerce.number().int().positive().default(120),

  // LLM
  LLM_PROVIDER: z.enum(['gemini', 'ollama', 'heuristic']).default('gemini'),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(60000),
  ALLOW_HEURISTIC_AI: bool(true),

  // Gemini (free-tier API key; key stays server-side only)
  GEMINI_API_KEY: z.string().optional(),
  // gemini-2.5-* is closed to new API keys; 3.5 flash-lite is the current
  // free-tier text model. Override with GEMINI_MODEL if Google rotates models.
  GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
  GEMINI_BASE_URL: z.string().default('https://generativelanguage.googleapis.com/v1beta'),
  // LangChain.js RAG uses Gemini embeddings stored as chunk vectors in MongoDB.
  GEMINI_EMBEDDING_MODEL: z.string().trim().min(1).default('gemini-embedding-001'),
  GEMINI_EMBEDDING_DIMENSIONS: z.coerce.number().int().min(128).max(3072).default(768),
  RAG_CHUNK_SIZE: z.coerce.number().int().min(200).max(4000).default(900),
  RAG_CHUNK_OVERLAP: z.coerce.number().int().min(0).max(1000).default(150),
  RAG_TOP_K: z.coerce.number().int().min(1).max(20).default(6),

  // Local Ollama (free, on-device) - optional fallback/dev use
  OLLAMA_BASE_URL: z.string().default('http://127.0.0.1:11434'),
  OLLAMA_MODEL: z.string().default('llama3.2:3b'),

  // Email (optional)
  EMAIL_PROVIDER: z.enum(['smtp', 'brevo']).default(isRender ? 'brevo' : 'smtp'),
  BREVO_API_KEY: z.string().trim().optional(),
  BREVO_SENDER_EMAIL: z.string().trim().pipe(z.union([z.literal(''), z.string().email()])).optional(),
  BREVO_SENDER_NAME: z.string().trim().max(70).default('MeetEase'),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_SECURE: bool(false),
  EMAIL_FROM: z.string().default('MeetEase <no-reply@meetease.local>'),

  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('❌ Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const raw = parsed.data;
const isTestRun = raw.NODE_ENV === 'test';
const frontendOrigin = httpOrigin(raw.FRONTEND_URL);
const extraOrigins = (raw.CORS_ORIGINS || '').split(',').map((value) => value.trim()).filter(Boolean);
const allowedOrigins = extraOrigins.map(httpOrigin);
if (!frontendOrigin || allowedOrigins.some((origin) => !origin)) {
  console.error('❌ FRONTEND_URL and CORS_ORIGINS must contain HTTP(S) origins without credentials, paths, or queries.');
  process.exit(1);
}

const localCompose = !isRender && !raw.SERVE_FRONTEND && frontendOrigin.startsWith('http://') &&
  ['localhost', '127.0.0.1', '[::1]'].includes(new URL(frontendOrigin).hostname);
if (isRender && !isProduction) {
  console.error('❌ Set NODE_ENV=production on Render.');
  process.exit(1);
}
if (isProduction) {
  if (
    (raw.ACCESS_TOKEN_SECRET?.trim().length ?? 0) < 32 ||
    (raw.REFRESH_TOKEN_SECRET?.trim().length ?? 0) < 32 ||
    raw.ACCESS_TOKEN_SECRET === raw.REFRESH_TOKEN_SECRET
  ) {
    console.error('❌ Set distinct ACCESS_TOKEN_SECRET and REFRESH_TOKEN_SECRET values of at least 32 characters in production.');
    process.exit(1);
  }
  if (!raw.MONGODB_URI || !/^mongodb(?:\+srv)?:\/\/[^/]/.test(raw.MONGODB_URI)) {
    console.error('❌ A configured MONGODB_URI (mongodb:// or mongodb+srv://) is required in production.');
    process.exit(1);
  }
  if (!localCompose && (!frontendOrigin.startsWith('https://') ||
    allowedOrigins.some((origin) => !origin?.startsWith('https://')))) {
    console.error('❌ FRONTEND_URL and CORS_ORIGINS must use HTTPS in production.');
    process.exit(1);
  }
}

function resolveEnvFile(): string {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), 'backend/.env'),
    path.resolve(__dirname, '../../.env'),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || candidates[0];
}

/**
 * In local development, persist randomly generated JWT secrets into the
 * git-ignored .env file so sessions survive server restarts. Secrets are never
 * logged, returned by the API, or written into source files. Tests and
 * production never write to .env.
 */
function persistLocalSecrets(missing: Record<string, string>): boolean {
  try {
    const envPath = resolveEnvFile();
    let content = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
    if (content.length && !content.endsWith('\n')) content += '\n';
    content += '\n# Locally generated persistent JWT secrets (never commit this file)\n';
    for (const [key, value] of Object.entries(missing)) content += `${key}=${value}\n`;
    fs.writeFileSync(envPath, content, { mode: 0o600 });
    try {
      fs.chmodSync(envPath, 0o600);
    } catch {
      // best effort on platforms without POSIX permissions
    }
    return true;
  } catch {
    return false;
  }
}

let secretsPersisted = true;
if (!raw.ACCESS_TOKEN_SECRET || !raw.REFRESH_TOKEN_SECRET) {
  const missing: Record<string, string> = {};
  if (!raw.ACCESS_TOKEN_SECRET) {
    raw.ACCESS_TOKEN_SECRET = crypto.randomBytes(32).toString('hex');
    missing.ACCESS_TOKEN_SECRET = raw.ACCESS_TOKEN_SECRET;
  }
  if (!raw.REFRESH_TOKEN_SECRET) {
    raw.REFRESH_TOKEN_SECRET = crypto.randomBytes(32).toString('hex');
    missing.REFRESH_TOKEN_SECRET = raw.REFRESH_TOKEN_SECRET;
  }
  // Only write during interactive/local development, never under tests,
  // production, or CI.
  if (!isProduction && !isTestRun && !process.env.CI) {
    secretsPersisted = persistLocalSecrets(missing);
  } else {
    secretsPersisted = false;
  }
  if (!secretsPersisted) {
    // Keep the generated values for this process only; env.generatedSecrets
    // below drives the user-facing warning.
  }
}

function resolveWhisperModelPath(configured: string): string {
  if (path.isAbsolute(configured)) return configured;
  const candidates = [
    path.resolve(process.cwd(), configured),
    path.resolve(process.cwd(), '..', configured),
    path.resolve(__dirname, '../../..', configured),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  // Graceful fallback: if a newly configured model has not been downloaded yet,
  // use whichever local Whisper model exists instead of breaking transcription.
  const modelDirCandidates = [
    path.resolve(process.cwd(), path.dirname(configured)),
    path.resolve(process.cwd(), '..', path.dirname(configured)),
    path.resolve(__dirname, '../../..', path.dirname(configured)),
  ];
  for (const dir of modelDirCandidates) {
    for (const fallback of ['ggml-small.en.bin', 'ggml-base.en.bin']) {
      const candidate = path.join(dir, fallback);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return path.resolve(process.cwd(), configured);
}

const resolvedWhisperModelPath = resolveWhisperModelPath(raw.WHISPER_MODEL_PATH);

function resolveVadModelPath(configured: string): string {
  if (path.isAbsolute(configured)) return configured;
  const candidates = [
    path.resolve(process.cwd(), configured),
    path.resolve(process.cwd(), '..', configured),
    path.resolve(__dirname, '../../..', configured),
    path.join(path.dirname(resolvedWhisperModelPath), path.basename(configured)),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return path.resolve(process.cwd(), configured);
}

const resolvedVadModelPath = resolveVadModelPath(raw.WHISPER_VAD_MODEL_PATH);

function resolveWhisperCli(configured: string): string {
  const candidates = [configured, '/opt/homebrew/bin/whisper-cli', '/usr/local/bin/whisper-cli', 'whisper-cli'];
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (candidate.includes('/')) {
      if (fs.existsSync(candidate)) return candidate;
    } else {
      return candidate;
    }
  }
  return configured;
}

const resolvedWhisperCli = resolveWhisperCli(raw.WHISPER_CLI_PATH);

function resolveVadCli(configured: string): string {
  const siblingName = 'whisper-vad-speech-segments';
  const sibling = path.isAbsolute(resolvedWhisperCli)
    ? path.join(path.dirname(resolvedWhisperCli), siblingName)
    : '';
  const candidates = [
    configured,
    sibling,
    '/opt/homebrew/bin/whisper-vad-speech-segments',
    '/usr/local/bin/whisper-vad-speech-segments',
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (candidate.includes('/')) {
      if (fs.existsSync(candidate)) return candidate;
    } else {
      return candidate;
    }
  }
  return configured;
}

const resolvedVadCli = resolveVadCli(raw.WHISPER_VAD_CLI_PATH);

// dotenv writes the *raw* WHISPER_* values back onto process.env. Code that
// reads process.env directly (and prefers it over `env`) would then bypass the
// path resolution above and hand whisper-cli a relative model path. That breaks
// every chunk when the server runs from backend/. Keep process.env in sync with
// the resolved values so both sources agree.
if (fs.existsSync(resolvedWhisperModelPath)) {
  process.env.WHISPER_MODEL_PATH = resolvedWhisperModelPath;
}
if (fs.existsSync(resolvedVadModelPath)) {
  process.env.WHISPER_VAD_MODEL_PATH = resolvedVadModelPath;
}
process.env.WHISPER_CLI_PATH = resolvedWhisperCli;
process.env.WHISPER_VAD_CLI_PATH = resolvedVadCli;

const whisperVadConfigured = Boolean(
  raw.WHISPER_USE_VAD && fs.existsSync(resolvedVadModelPath) && resolvedVadCli,
);

export const env = {
  ...raw,
  FRONTEND_URL: frontendOrigin,
  ENABLE_DEV_TOKENS: !isProduction && raw.ENABLE_DEV_TOKENS,
  ALLOW_MOCK_TRANSCRIPTION: !isProduction && raw.ALLOW_MOCK_TRANSCRIPTION,
  WHISPER_CLI_PATH: resolvedWhisperCli,
  WHISPER_MODEL_PATH: resolvedWhisperModelPath,
  WHISPER_VAD_CLI_PATH: resolvedVadCli,
  WHISPER_VAD_MODEL_PATH: resolvedVadModelPath,
  ACCESS_TOKEN_SECRET: raw.ACCESS_TOKEN_SECRET,
  REFRESH_TOKEN_SECRET: raw.REFRESH_TOKEN_SECRET,
  isProduction,
  isRender,
  isTest: raw.NODE_ENV === 'test',
  storageDir: path.isAbsolute(raw.STORAGE_DIR)
    ? raw.STORAGE_DIR
    : path.resolve(process.cwd(), raw.STORAGE_DIR),
  corsOrigins: [...new Set([frontendOrigin, ...allowedOrigins.filter((origin): origin is string => Boolean(origin))])],
  whisperConfigured: fs.existsSync(resolvedWhisperModelPath),
  whisperVadConfigured,
  openaiSttConfigured: Boolean(raw.OPENAI_API_KEY && raw.OPENAI_API_KEY.trim()),
  groqSttConfigured: Boolean(raw.GROQ_API_KEY),
  llmConfigured:
    raw.LLM_PROVIDER === 'gemini'
      ? Boolean(raw.GEMINI_API_KEY)
      : raw.LLM_PROVIDER === 'ollama',
  geminiConfigured: Boolean(raw.GEMINI_API_KEY),
  ragConfigured: raw.LLM_PROVIDER === 'gemini' && Boolean(raw.GEMINI_API_KEY && raw.GEMINI_API_KEY.trim()),
  emailConfigured: raw.EMAIL_PROVIDER === 'brevo'
    ? Boolean(raw.BREVO_API_KEY && raw.BREVO_SENDER_EMAIL)
    : Boolean(raw.SMTP_HOST && raw.SMTP_USER && raw.SMTP_PASS),
  generatedSecrets: !secretsPersisted,
  cookieSecure: (isProduction && !localCompose) || (raw.COOKIE_SECURE ?? frontendOrigin.startsWith('https://')),
};

if (env.generatedSecrets && !env.isTest) {
  console.warn(
    '⚠️  Using ephemeral JWT secrets. Could not persist secrets to backend/.env; set ACCESS_TOKEN_SECRET / REFRESH_TOKEN_SECRET for stable sessions.',
  );
}

if (env.whisperConfigured && raw.WHISPER_USE_VAD && !env.whisperVadConfigured && !env.isTest) {
  console.warn(
    '⚠️  Local Whisper VAD model/CLI not found. Noise filtering will rely on text filters only. Set WHISPER_VAD_MODEL_PATH and WHISPER_VAD_CLI_PATH (see README for local model download links).',
  );
}
