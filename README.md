# MeetEase

A production-shaped, full-stack AI meeting assistant: record a real meeting from the browser, stream the audio into live transcription, generate summaries and action items, chat with the transcript, and share results with your team.

Everything in the UI is driven by real API data and real database queries. There are no hard-coded dashboard numbers, no fabricated transcripts and no fake AI responses. When a provider is not configured, the product says so and falls back to a clearly labelled local capability instead of pretending.

- **Frontend:** React 18 + TypeScript + Vite + Tailwind CSS, Radix primitives, TanStack Query, Zustand, Recharts, Socket.IO client
- **Backend:** Node.js + Express + TypeScript (CommonJS), Mongoose, Socket.IO, Zod, Swagger/OpenAPI
- **Database:** MongoDB — local `mongodb://127.0.0.1:27017/meetease` by default in `backend/.env`, Atlas/self-hosted via `MONGODB_URI`, with a real persistent embedded MongoDB binary only as a fallback when no URI is configured
- **Speech (server-side):** OpenAI audio transcription via `OPENAI_API_KEY` (`whisper-1` by default; segment timestamps + language auto-detection), with local whisper.cpp as an on-device fallback when the key is absent. There is no browser `SpeechRecognition` path — audio is always transcribed on the server.
- **AI (Gemini free tier, ₹0):** Google Gemini through a server-side key in `backend/.env` (`GEMINI_API_KEY`, default model `gemini-3.5-flash-lite`). A deterministic heuristic analyser is used only as an honest, clearly labelled fallback labelled **Heuristic analysis** — never presented as Gemini output. No paid APIs or paid fallback.

## Contents

- [Feature overview](#feature-overview)
- [Architecture](#architecture)
- [Real vs. configured behaviour](#real-vs-configured-behaviour)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Live transcription](#live-transcription)
- [AI behaviour](#ai-behaviour)
- [Testing](#testing)
- [Docker](#docker)
- [Repository layout](#repository-layout)
- [API](#api)
- [Security notes](#security-notes)
- [Known limitations](#known-limitations)
- [Troubleshooting](#troubleshooting)

## Feature overview

| Area | What works |
| --- | --- |
| Accounts | Register, sign in, rotating refresh sessions, logout, forgot/reset password, change password, profile and preferences, session revocation |
| Meetings | Create, schedule, edit, rename, favourite, archive/restore, soft-delete and purge, folders, tags, search, filter and sort |
| Live recording | Microphone capture via `getUserMedia`, meeting/tab audio via `getDisplayMedia`, independent streams with truthful per-source states (connecting, connected, muted, paused, disconnected, error), pause/resume, live levels, elapsed timer, live transcript, presence, reconnect-safe Socket.IO transport, optional MediaRecorder archive mixed without clipping |
| Transcription | Server-side OpenAI transcription (8s near-live chunks, segment timestamps, language auto-detect) with local whisper.cpp fallback, source tagging (`mic` / `system`), meeting-relative timestamps, persisted segments, honest source labels (no fake diarization), speaker renaming, bounded reconnect/retry with visible errors |
| AI | Summary with topics/decisions/risks/open questions, length-aware condensation, action-item extraction with owners/deadlines/priority/evidence and suggestion-vs-commitment marking, follow-up email, agenda, meeting chat with citations, cross-meeting search/chat, insights and analytics |
| Action items | Meeting and global task lists, statuses, priorities, assignees, deadlines, duplicate suggestions, reminders |
| Sharing | Workspace and private visibility, participant roles (`viewer` / `editor` / `owner`), expiring invitation links, email invitations when SMTP is configured, invite acceptance, shared-meeting view |
| Notifications | In-app notification centre, unread count, real-time push over Socket.IO, mark read, clear read, deadline reminders |
| Exports | Transcript as TXT/SRT/VTT/JSON, summary as Markdown/TXT/PDF/DOCX, recording download |
| Developer UX | Swagger UI at `/api/docs`, health/configuration endpoint, typed frontend API client, background job runner, seed script, Vitest integration tests, Playwright smoke journeys |

### Pages

Public: landing, login, register, forgot/reset password, invitation preview, 404.

Authenticated: dashboard, live recording, meeting detail (Summary, Action items, Transcript, Overview, Ask AI, Insights, Share — results open on Summary and link out to the full transcript), library, global action items, Ask MeetEase (cross-meeting AI), notifications, settings (profile, preferences, workspace, security/sessions, integrations).

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React + Vite SPA]
    MIC[getUserMedia mic]
    SYS[getDisplayMedia system audio]
    PCM[Web Audio → 16 kHz mono PCM]
    REC[MediaRecorder archive]
  end

  subgraph API["Express API + Socket.IO"]
    AUTH[Auth / sessions]
    MEET[Meetings / transcripts / tasks / sharing]
    JOBS[Background job runner]
    AIL[AI orchestration]
    STT[STT abstraction]
  end

  subgraph LocalAI["AI & local speech (₹0)"]
    WH[whisper.cpp + ggml-base.en.bin]
    GEM[Gemini free-tier API (server-side key)]
    SMTP[SMTP email (optional)]
  end

  DB[(MongoDB)]
  DISK[(Local disk storage)]

  UI -->|REST /api| AUTH
  UI -->|REST /api| MEET
  UI <-->|Socket.IO: audio + presence + live events| API
  MIC --> PCM
  SYS --> PCM
  PCM -->|tagged mic / system chunks| STT
  MIC --> REC
  STT --> WH
  AIL --> GEM
  JOBS --> AIL
  JOBS --> SMTP
  AUTH --> DB
  MEET --> DB
  MEET --> DISK
  AIL --> DB
  STT --> DB
```

### Live transcription sequence

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Socket.IO gateway
  participant D as OpenAI transcription / whisper.cpp
  participant DB as MongoDB

  B->>S: auth: access token
  B->>S: meeting:join { meetingId }
  S-->>B: role, meeting status, presence, STT availability
  B->>S: audio:start { source: mic|system, offsetSec }
  S->>D: open provider stream
  loop every PCM chunk
    B->>S: audio:chunk (Int16, 16 kHz mono)
    S->>D: forward chunk
    D-->>S: partial / final transcript
    S-->>B: transcript:partial / transcript:segment
    S->>DB: persist final segments
  end
  B->>S: audio:stop
  B->>S: meeting:stop
  S->>DB: status=processing → summary + tasks jobs
```

### Authentication model

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API

  B->>A: POST /api/auth/login
  A-->>B: access JWT in memory + rotating refresh cookie (httpOnly)
  B->>A: POST /api/auth/refresh (cookie)
  A-->>B: new access JWT + rotated refresh cookie
  Note over A: Reuse of an old refresh token revokes the session family
```

Access tokens are short-lived and kept in memory only. Refresh tokens live in an `httpOnly` cookie and are rotated on every refresh. Sessions are stored in MongoDB and can be revoked individually or all at once. Changing a password revokes other sessions.

## Real vs. configured behaviour

| Capability | Fully available when | Without configuration |
| --- | --- | --- |
| Microphone transcription | `OPENAI_API_KEY` (server-side), or local `whisper-cli` + `models/ggml-small.en.bin` + Silero VAD model | Recording is blocked with a clear configuration error. Browser speech recognition is never used. |
| System / tab audio transcription | Same server transcription provider | Capture works; system audio is transcribed by the configured server provider. |
| Diarization | Not enabled | UI shows honest source labels (Microphone / Meeting audio). No fake speaker identities. |
| Summaries, tasks, chat, insights | `GEMINI_API_KEY` in `backend/.env` (free tier) | Deterministic local extractive analysis labelled **Heuristic analysis** when Gemini is unavailable or its free-tier quota is exhausted. |
| Invitation emails | `SMTP_HOST` + credentials | Shareable invitation links are still generated and work |
| Dashboard analytics | Always | 100% computed from MongoDB queries for the current user's accessible meetings |
| Recording archive | Always | Stored on local disk under `STORAGE_DIR/recordings/...` |

The `/api/health` endpoint returns live feature status (speech, LLM, email, storage, jobs) and the dashboard/live-recording/settings pages surface it.

## Quick start

Prerequisites: Node.js 20+ (tested on Node 24), npm 10+. MongoDB and Docker are **not** required for local development.

```bash
# 1. Install workspace dependencies
npm install

# 2. Create local backend config (all values optional in development)
cp backend/.env.example backend/.env

# 3. Add your free Gemini key to backend/.env (server-side only)
#    GEMINI_API_KEY=your-key-from-https://aistudio.google.com/apikey
#    GEMINI_MODEL=gemini-3.5-flash-lite

# 4. Seed a demo account and one real, fully analysed meeting
npm run seed -w backend

# 5. Run API + web app together
npm run dev
```

Open:

- Web app: <http://localhost:5173>
- API health: <http://localhost:4000/api/health>
- Swagger UI: <http://localhost:4000/api/docs>

Demo credentials created by the seed script:

```text
demo@meetease.ai / DemoPass123!
sam@meetease.ai  / DemoPass123!
```

The seed script is idempotent and skips work when the demo meeting already exists.

### Useful scripts

```bash
npm run dev              # API (tsx watch) + web (Vite) together
npm run dev:backend      # API only
npm run dev:frontend     # web only
npm run build            # build backend + frontend
npm run typecheck        # backend + frontend TypeScript
npm run lint             # backend + frontend ESLint
npm run test             # backend + frontend unit/integration tests
npm run test:e2e         # Playwright browser journeys
npm run seed -w backend  # seed demo data
```

## Configuration

Backend configuration lives in `backend/.env` (see `backend/.env.example`). Every variable is optional in development; production enforces real secrets and a MongoDB URI.

| Variable | Default | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test`, `production` |
| `PORT` | `4000` | API port |
| `FRONTEND_URL` | `http://localhost:5173` | Primary CORS origin and link base for invitations |
| `CORS_ORIGINS` | `FRONTEND_URL` | Comma-separated extra allowed origins |
| `MONGODB_URI` | — (set to `mongodb://127.0.0.1:27017/meetease` in local `backend/.env`) | MongoDB connection string. Required in production. When set, connection failures are reported clearly instead of silently falling back |
| `MONGODB_DB_NAME` | `meetease` | Database name |
| `ACCESS_TOKEN_SECRET` / `REFRESH_TOKEN_SECRET` | generated once and persisted to ignored `backend/.env` (mode `0600`) in local dev | JWT signing secrets. Required in production; existing values are never overwritten or logged |
| `ACCESS_TOKEN_TTL` | `20m` | Access-token lifetime |
| `REFRESH_TOKEN_TTL_DAYS` | `30` | Refresh-token lifetime |
| `ENABLE_DEV_TOKENS` | `true` in dev | Returns reset links/tokens in non-production responses |
| `STORAGE_DIR` | `uploads` | Recording storage root |
| `MAX_UPLOAD_MB` | `250` | Maximum recording upload |
| `AUDIO_RETENTION_DAYS` | `30` | Retention job window for audio files |
| `STT_PROVIDER` | `openai` | `openai`, `whisper` or `mock` (server-side only) |
| `OPENAI_API_KEY` | — | Server-side OpenAI key for audio transcription |
| `OPENAI_TRANSCRIPTION_MODEL` | `whisper-1` | OpenAI transcription model (`whisper-1` returns segment timestamps) |
| `OPENAI_STT_CHUNK_SECONDS` | `8` | Audio chunk length sent to OpenAI |
| `OPENAI_STT_LANGUAGE` | — | Empty auto-detects English/Hindi/mixed audio |
| `STT_PROMPT` | — | Optional names/product glossary used as a transcription hint (not transcript content) |
| `WHISPER_CLI_PATH` | `whisper-cli` | Local whisper.cpp binary (fallback) |
| `WHISPER_MODEL_PATH` | `models/ggml-small.en.bin` | Local Whisper model path (falls back to an installed `ggml-base.en.bin` if missing) |
| `WHISPER_USE_VAD` | `true` | Use Silero VAD to skip silence/keyboard noise while preserving timestamps |
| `WHISPER_VAD_CLI_PATH` | `whisper-vad-speech-segments` | VAD helper bundled with Homebrew whisper.cpp |
| `WHISPER_VAD_MODEL_PATH` | `models/ggml-silero-v6.2.0.bin` | Silero VAD ggml model path |
| `WHISPER_VAD_THRESHOLD` / `WHISPER_VAD_MIN_SILENCE_MS` / `WHISPER_VAD_PAD_MS` | `0.5` / `500` / `300` | VAD tuning (threshold, min silence, padding around speech) |
| `WHISPER_LANGUAGE` | `en` | Language (`en` recommended on this model) |
| `WHISPER_THREADS` | `4` | CPU threads (keep modest on M1 8GB) |
| `WHISPER_CHUNK_SECONDS` | `12` | Local chunk length; longer chunks keep names and deadlines together |
| `ALLOW_MOCK_TRANSCRIPTION` | `true` | Allows explicitly labelled mock mode only |
| `LLM_PROVIDER` | `gemini` | `gemini` (free tier), `ollama` (local, optional) or `heuristic` |
| `GEMINI_API_KEY` | — | Server-side Gemini key; never exposed to the frontend |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Free-tier Gemini text model |
| `GEMINI_BASE_URL` | `https://generativelanguage.googleapis.com/v1beta` | Gemini REST endpoint |
| `LLM_TIMEOUT_MS` | `60000` | Provider request timeout |
| `ALLOW_HEURISTIC_AI` | `true` | Allows the labelled heuristic fallback |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `SMTP_SECURE` | — | Optional invitation email |
| `EMAIL_FROM` | `MeetEase <no-reply@meetease.local>` | Sender identity |
| `RATE_LIMIT_MAX` / `AUTH_RATE_LIMIT_MAX` | `300` / `30` | Global and auth rate limits |
| `TRUST_PROXY` | `false` | Set when deployed behind a trusted proxy |
| `COOKIE_SECURE` | derived from `FRONTEND_URL` | Marks the refresh cookie `Secure`; automatically true for HTTPS origins |

No frontend environment variables are required: the SPA calls the relative `/api` and `/socket.io` paths so the refresh cookie remains same-site in development and behind the provided nginx proxy.

## Live transcription

1. `getUserMedia` and/or `getDisplayMedia` create independent audio streams. Each stream keeps its own capture pipeline so mic and meeting audio remain separately attributable.
2. A Web Audio ScriptProcessor downmixes each stream to mono, resamples to 16 kHz, and converts to signed 16-bit PCM. Stereo meeting audio is averaged rather than half-dropped.
3. The client emits `audio:chunk` with the source (`mic` or `system`) and a meeting-relative offset over the authenticated Socket.IO connection. Pause stops emitting chunks without tearing down the stream or timer.
4. The server authorises the room, enforces role/payload/rate limits, buffers audio, and transcribes it in short chunks (near-live) using the configured server provider: OpenAI transcription first, then local whisper.cpp. Mic and system audio are processed as independent sources.
5. Final segments are persisted with meeting-relative timestamps and honest source labels (`Microphone`, `Meeting audio`). No fake diarization/person identities are invented.
6. The optional MediaRecorder archive sums the independent streams through per-source gain and a limiter to avoid clipping, then uploads on stop and enqueues summary/task jobs.
7. Stopping the recording flushes any remaining buffered audio before the meeting is marked complete, so the tail of the conversation is not lost.

Server transcription details:

- Audio never leaves the server for browser recognition. The OpenAI key stays in `backend/.env` and is never sent to the client.
- Leave `OPENAI_STT_LANGUAGE` empty to auto-detect language per chunk. This handles English, Hindi and mixed-language meetings; forcing a code can hurt mixed audio.
- `STT_PROMPT` is an optional deployment glossary (for example attendee names or product terms). It is sent to Whisper only as a spelling hint and never becomes transcript text. Leave it empty unless you have verified it helps with your model and audio.
- Local whisper defaults to `ggml-small.en.bin` (better names, punctuation and technical terms than `base.en` on Apple M1) with Silero VAD (`ggml-silero-v6.2.0.bin`). VAD masks silence, keyboard clicks and screenshot sounds on the original timeline before transcription, and text filters drop remaining non-speech captions such as `(keyboard clicking)`, `(gavel bangs)` and repetition loops. Models are local, free and git-ignored; download `ggml-small.en.bin` from `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en.bin` and the VAD model from `https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v6.2.0.bin` into `models/`. Set `WHISPER_USE_VAD=false` to fall back to text/energy filtering only.
- Local whisper uses 12-second chunks by default (`WHISPER_CHUNK_SECONDS`). Streaming waits briefly for a natural pause (up to +2.5s) instead of cutting mid-name, while keeping latency bounded; stop flushes all remaining chunks. Short 5-second chunks used to turn "Neha" into "The NEAR".
- Whisper's word-level token offsets split long acoustic segments into sentence-level segments with their own timestamps; merged analysis blocks keep their original constituent segments (`parts`) so summaries/action items cite each sentence's real supporting timestamp instead of one block start time.
- Before summaries and action items run, adjacent unfinished ASR fragments from the same speaker are merged into sentences. This keeps "Neha will test the app by" and "Saturday." together so the owner and deadline are not split. A subjectless task fragment with a deadline ("Database testing by Saturday.") is also attached to the immediately preceding assignment from the same speaker, while a fragment that names another owner, uses an imperative or introduces a second deadline stays separate.
- Merged analysis sentences are split again before unpunctuated decision and follow-up clauses ("…by Sunday we have decided to use MongoDB… our next meeting is scheduled…"), so a task clause never absorbs a decision, follow-up or closing remark as its evidence. A truncated clock such as "10 a." is treated as a sentence ending and normalised to "10am" for the follow-up schedule.
- Analysis text collapses accidental immediate duplicate content words ("documentation documentation") but preserves deliberate repetition such as "very very" or "no no". Displayed transcripts are not rewritten.
- `whisper-1` is used by default because it returns segment timestamps in `verbose_json`. `gpt-4o-transcribe` models return plain text, so each chunk becomes one timestamped segment.
- If neither `OPENAI_API_KEY` nor a local Whisper model is available, recording is disabled with an explicit configuration error. There is deliberately no silent browser fallback.

Mock mode (`STT_PROVIDER=mock` / explicit toggle) never invents meeting content. It emits a clearly marked placeholder stream for transport testing only.

## AI behaviour

- When Gemini is configured, summaries, action items, titles, follow-up email, agenda, meeting chat and insights call the native Gemini `generateContent` API with strict JSON response mode. Summaries and action items send the complete finalized transcript (Gemini's context window is large), while other providers keep a conservative chunked path. Requests are retried with bounded timeouts, and transient 503s or retired model names fall back across current free-tier models. The response is validated and normalised against a strict schema; malformed output is rejected rather than shown.
- Summaries are length-aware: short meetings are condensed to 1–3 sentences, longer meetings get an executive paragraph plus key points. Filler and disfluencies are removed, key points may not restate the executive summary, and a summary is never a copy of the transcript.
- Action items carry title, owner (only when a person is actually named), deadline text and parsed date, status, priority, source speaker/timestamp and supporting evidence. Ownership is validated clause-by-clause against the transcript: a name from a nearby clause (for example a misheard "Shubh" becoming "should will handle…") is never borrowed, and unreliable owners are left unassigned. Evidence is checked against the transcript: if the model paraphrases or invents a quote, it is replaced with the closest verbatim transcript line. Suggestions are flagged separately from firm commitments, duplicates are collapsed, and diarization labels such as `Speaker 2` are never treated as owners.
- Summaries are deduplicated across decisions, discussion points, key takeaways and extracted action items; every point/decision cites its own supporting transcript timestamp. Explicit follow-up meetings/review dates spoken in the transcript (for example "next review meeting on Monday at 10am" or ASR-truncated "Monday at 10 a.") are surfaced in follow-up recommendations with their full stated time, while unsupported model dates and missing times are never invented.
- When Gemini is not configured, its quota is exhausted, or the provider fails, a deterministic heuristic analyser produces the same sections from the transcript. Provider metadata (`heuristic`) is displayed in the UI together with the provider error, and heuristic output is never presented as Gemini output.
- Speakers in a summary are mirrored from the persisted transcript speakers only; the analyser does not invent attendees.
- Chat answers include citations (segment, speaker, timestamp, quote) when matched. If nothing relevant is found, the assistant says so instead of inventing an answer.
- All AI outputs are editable before sharing; nothing is silently overwritten.

## Testing

### Unit and integration tests

```bash
# Backend: Node + Supertest against a real embedded MongoDB instance
npm run test -w backend

# Frontend: Vitest + Testing Library
npm run test -w frontend

# Static checks
npm run typecheck
npm run lint

# Production build
npm run build
```

The backend suite (82 tests across 9 files: API integration, heuristic quality, real-meeting regressions, AI grounding/clause ownership/timestamp/follow-up/dedupe regressions, task quality, STT/audio helpers, Whisper parsing/VAD/session integration, DB config and local JWT-secret persistence) covers health/config reporting, registration/login, refresh rotation and reuse handling, meeting lifecycle, transcript persistence with stable speaker labels, permissions, summary condensation, speakers, action-item owners/deadlines/suggestions (including four named owners in one turn and garbled-owner clauses), tentative-suggestion filtering, OpenAI/whisper provider selection and timestamp mapping, keyboard/gavel noise filtering, repetition-loop suppression, merged-block timestamp grounding, unpunctuated decision/follow-up splitting, exact raw-transcript task/decision preservation, explicit follow-up date/time extraction, cross-section deduplication, clear configured-MongoDB failures, persistent local secret generation/reuse (0600, no writes in tests) and sharing. Automated API/config tests use an isolated in-memory MongoDB (`meetease_test`), never the local app database. The frontend suite (28 tests across 5 files) covers formatting helpers, audio capture helpers, theme storage fallback, UI primitives, status components and the 404 page.

### What has actually been verified

| Layer | Status in this environment |
| --- | --- |
| Unit tests (heuristic summary/tasks, STT provider selection/timestamp mapping, tentative-task filtering, utils, UI primitives) | Run and passing |
| API integration (Supertest + real embedded MongoDB) | Run and passing |
| Real browser journeys (Playwright/Chromium against the real API and SPA) | Run and passing |
| Live microphone / tab-audio capture on physical hardware | **Not** exercised here; requires a real browser permission prompt and audio device |
| Local whisper.cpp STT | **Verified locally** with `whisper-cli` + `models/ggml-small.en.bin` + Silero VAD on generated speech and saved recording fixtures; live meeting capture (especially Google Meet and simultaneous mic+tab capture) depends on browser permissions/hardware and remains manually unverified here |
| OpenAI transcription | **Not exercised here** — `OPENAI_API_KEY` is not configured in this environment. The provider, chunking, timestamp mapping, error mapping and configuration gate are implemented and typechecked; add a key to verify live. |
| Gemini summaries/tasks | **Verified live** on the seeded saved transcript with `gemini-3.5-flash-lite`; invalid-key and free-tier 429 errors are mapped to clear messages |
| Docker Compose deployment | **Not** built here (`docker` is unavailable in this environment) |

No mocked hardware or vendor response is reported as a real-device or live-vendor test.

### Browser journeys (Playwright)

```bash
# First run only
npx playwright install chromium

# From the repository root
npm run test:e2e
```

The Playwright config starts the real API and Vite servers itself, seeds demo data, and verifies:

1. The landing page and auth entry points render.
2. The seeded user can sign in, see real analytics, browse the library and open a meeting.
3. Invalid credentials show a visible error and do not create a session.
4. Protected routes redirect anonymous visitors to `/login?next=...`.
5. Dashboard, action items, Ask MeetEase, notifications, settings and every meeting tab render without client-side errors.

Notes:

- The E2E config reuses an existing dev server when one is already running. Because the default config also seeds the demo account and creates a share link, point it at a disposable database and matching frontend URL when you do not want to touch your local `meetease` data: start the backend on port 4001 with `MONGODB_URI=mongodb://127.0.0.1:27017/meetease_e2e FRONTEND_URL=http://localhost:5174 PORT=4001`, seed that DB, run Vite on 5174 with `VITE_API_PROXY=http://localhost:4001 npm run dev -w frontend -- --port 5174 --strictPort`, then run `E2E_WEB_URL=http://localhost:5174 E2E_API_URL=http://localhost:4001 npm run test:e2e -w frontend`. `FRONTEND_URL` must match the URL being browsed so shared links open the test frontend, and `VITE_API_PROXY` keeps the isolated frontend pointed at the isolated backend.
- Only one backend using the embedded MongoDB data directory should run at a time.
- To test a Docker deployment, point `E2E_WEB_URL` / `E2E_API_URL` at the running stack and use `reuseExistingServer`.

## Docker

The compose stack runs MongoDB, the API image and an nginx-served SPA image with `/api` and `/socket.io` reverse-proxied to the API.

```bash
cp .env.example .env
# Fill ACCESS_TOKEN_SECRET and REFRESH_TOKEN_SECRET, then optionally:
#   LLM_PROVIDER=gemini
#   GEMINI_API_KEY=your-key   # free tier; server-side only

docker compose up --build
```

Open <http://localhost:8080> (or `APP_PORT`). Uploads and Mongo data live in named volumes. The backend runs with `NODE_ENV=production`, which rejects missing secrets or `MONGODB_URI`.

## Repository layout

```text
.
├── backend/
│   ├── src/
│   │   ├── __tests__/        # Supertest integration suite
│   │   ├── config/           # env validation + MongoDB connection
│   │   ├── controllers/      # HTTP handlers
│   │   ├── docs/             # OpenAPI document
│   │   ├── jobs/             # in-process runner + scheduler
│   │   ├── middleware/       # auth, authorisation, errors, rate limits
│   │   ├── models/           # Mongoose models
│   │   ├── providers/        # STT (OpenAI / Whisper local / mock) + LLM (Gemini/Ollama/heuristic)
│   │   ├── routes/           # Express routers
│   │   ├── scripts/          # seed
│   │   ├── services/         # business logic, AI, exports, storage
│   │   ├── sockets/          # authenticated realtime gateway
│   │   ├── utils/            # text, time, logger, errors
│   │   ├── app.ts            # Express app factory
│   │   └── index.ts          # server bootstrap
│   ├── .env.example
│   └── Dockerfile
├── frontend/
│   ├── src/
│   │   ├── components/       # UI primitives, layout, meeting pieces
│   │   ├── hooks/            # Socket room/presence/notification hooks
│   │   ├── lib/              # API client, types, audio, utils, socket
│   │   ├── pages/            # landing, auth, dashboard, library, meeting…
│   │   ├── store/            # auth + theme Zustand stores
│   │   └── test/             # Vitest setup
│   ├── e2e/                  # Playwright smoke journeys
│   ├── nginx.conf
│   └── Dockerfile
├── docs/IMPLEMENTATION_PLAN.md
├── docker-compose.yml
├── .env.example
└── package.json              # npm workspaces + top-level scripts
```

## API

Interactive docs: <http://localhost:4000/api/docs> · raw spec: <http://localhost:4000/api/docs.json>

All responses follow:

```json
{ "success": true, "data": {}, "meta": {} }
```

```json
{ "success": false, "error": { "code": "STRING_CODE", "message": "Human readable", "details": {} } }
```

Main route groups:

- `/api/auth` — register, login, refresh, logout, profile, preferences, password, sessions
- `/api/meetings` — CRUD, start/stop, recording upload/download, transcript, summaries, AI, tasks, participants, invitations, exports
- `/api/tasks` — global action items, summaries, duplicate detection
- `/api/folders`, `/api/notifications`, `/api/analytics`, `/api/ai`, `/api/invitations`, `/api/search`

Socket.IO events include `meeting:join`, `meeting:leave`, `audio:start`, `audio:chunk`, `audio:stop`, `transcript:partial`, `transcript:segment`, `participant:joined`, `participant:left`, `meeting:updated`, `summary:updated`, `task:updated` and `notification:new`.

## Security notes

- Helmet, CORS allow-list, JSON/body limits and route-specific rate limits.
- Refresh token rotation with reuse detection; access token in memory only.
- Password hashing with bcrypt; password change revokes other sessions.
- Meeting access is explicit: owner + invited participants. Workspace visibility does not grant transcript access.
- Role checks on every read/write path (`viewer` < `editor` < `owner`).
- Upload type/size validation; storage paths are traversal-protected.
- Zod validation for request bodies/queries; central error handler hides internals in production.
- Recording retention and explicit purge endpoints.

## Known limitations

- **Server-side STT.** Audio is transcribed on the server via OpenAI (when `OPENAI_API_KEY` is set) or local whisper.cpp. Browser speech recognition is not used; without a provider, recording is blocked with a configuration error. Analysis uses the Gemini free tier or the labelled heuristic fallback. SMTP is optional for invite emails only.
- **Physical capture was not exercised in this environment.** Microphone/tab-audio behaviour is implemented against the real browser APIs, but a real device pass (permissions, device switching, system-audio share) still needs to be run manually.
- **PCM capture uses `ScriptProcessorNode`.** It has the widest support but is deprecated; an AudioWorklet path would move resampling off the main thread.
- **Browser STT is not a fallback.** All speech recognition happens on the server. Diarization is not enabled; microphone and meeting audio are kept as separate honest sources.
- **Heuristic AI is not an LLM.** It is deterministic and clearly labelled; quality is lower than a configured model.
- **Storage is local disk.** The abstraction is S3-ready but no S3 driver ships yet.
- **Jobs are in-process.** The scheduler/runner is not a distributed queue; run a single API instance or externalise jobs before horizontal scaling.
- **Embedded MongoDB is development-only.** Production requires `MONGODB_URI`.
- **No email delivery without SMTP.** Shareable invitation links always work.
- **No payment/billing or organisation-level multi-tenancy.** Workspaces are per-user collaboration spaces, not billed orgs.
- **The repository is not a git repo yet** in this environment; nothing has been committed.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `MONGODB_URI is required in production` | Set `MONGODB_URI` when `NODE_ENV=production` |
| `Could not connect to configured MongoDB at …` | Start MongoDB (`brew services start mongodb-community` on macOS) or fix `MONGODB_URI` in `backend/.env`; the backend no longer silently falls back when a URI is configured |
| Embedded Mongo fails to start | Ensure only one backend uses `backend/.data/mongo`; stop stale `mongod`/`tsx watch` processes |
| Mic prompt never appears | Use `localhost` or HTTPS; check browser site permissions |
| System audio is silent | Pick a tab/window and enable “Share tab audio”; Chrome only exposes audio for eligible sources |
| Transcription says “not available” | Confirm a local Whisper model exists in `models/` (`ggml-small.en.bin` or `ggml-base.en.bin`) and `whisper-cli` is installed (`/opt/homebrew/bin/whisper-cli` on Apple Silicon). For noise filtering also install `ggml-silero-v6.2.0.bin` and `whisper-vad-speech-segments`; without them text/energy filters still apply. |
| AI shows “heuristic” | Set `GEMINI_API_KEY` in `backend/.env` (free tier), check for quota/429 errors in the UI or logs, then restart the backend |
| Invitation email not sent | Configure SMTP; use the generated link instead |
| Login works then expires | Ensure `backend/.env` is writable so missing `ACCESS_TOKEN_SECRET` / `REFRESH_TOKEN_SECRET` values can be generated once and persisted (or set them manually); production requires them to be set |
| Playwright cannot find a browser | `npx playwright install chromium` |
| Build warns about a large chunk | Expected until route-level manual chunks are tuned; the production build succeeds |

---

Built as a complete, runnable reference implementation rather than a mockup: real audio capture, real transcript persistence, real database analytics, real permissions, real exports and honest configuration states.
