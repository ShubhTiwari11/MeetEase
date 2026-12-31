# MeetEase

MeetEase turns microphone and browser-tab audio into a searchable meeting record. It streams transcripts over Socket.IO, extracts decisions and tasks, and links answers back to the words people used.

**How can I check an answer?** Open **Ask AI** on a saved meeting. The [retrieval service](backend/src/services/ai/rag.service.ts) ranks transcript chunks, checks the returned segment IDs and attaches timestamps from the original transcript. When no valid citation survives, it returns a no-answer message.

[Live demo](https://shubh-tiwari.vercel.app/meetease.html) · [Run locally](#run-locally) · [Retrieval and citations](#meeting-qa-with-langchainjs-rag) · [Tests](#testing) · [Screenshots](#screenshots)

The Render demo may take a minute to wake up. For the retrieval features on this branch, check `data.features.rag` in [the health response](https://meetease-9mjh.onrender.com/api/health). If that field is missing, run the current source locally.

## What you can do

- **Record and transcribe:** Capture the microphone, a shared browser tab, or both. See timestamped transcript segments as they arrive, with separate microphone and tab audio labels.
- **Review and follow up:** Generate editable Gemini summaries with decisions, open questions, and transcript references. Extract action items with assignees and deadlines when supported by the conversation, then update their status and priority.
- **Find past meetings:** Browse meeting history, organize meetings with folders and tags, search transcripts, or ask questions about saved meetings with transcript citations. Each meeting summary includes an **Ask AI** entry point backed by LangChain.js retrieval-augmented generation (RAG).
- **Share and export:** Invite collaborators with viewer or editor access, or copy an expiring, revocable summary-only link. Export transcripts as TXT, SRT, VTT, or JSON and summaries as Markdown, TXT, PDF, or DOCX. Download audio while the recording file is available.

## Screenshots

Captured from the deployed app in a separate demo workspace. A browser test microphone played scripted speech with fictional names; Groq transcribed the audio and Gemini generated the summary. Select an image to view it at full size.

| Dashboard | Live recording and transcription |
| :--- | :--- |
| [![MeetEase dashboard with meeting activity and recent meetings](docs/screenshots/dashboard.png)](docs/screenshots/dashboard.png) | [![Active recorder with timestamped transcript segments](docs/screenshots/live-recording-transcription.png)](docs/screenshots/live-recording-transcription.png) |
| **AI-generated meeting summary** | **Action items with assignees and deadlines** |
| [![Gemini-generated meeting summary and decisions](docs/screenshots/ai-meeting-summary.png)](docs/screenshots/ai-meeting-summary.png) | [![Meeting tasks with named owners and due dates](docs/screenshots/action-items-assignees-deadlines.png)](docs/screenshots/action-items-assignees-deadlines.png) |
| **Meeting library** | **Summary sharing** |
| [![Meeting library with search, status filter, and demo meeting history](docs/screenshots/meeting-library.png)](docs/screenshots/meeting-library.png) | [![Summary sharing interface with email and copyable link options](docs/screenshots/summary-sharing.png)](docs/screenshots/summary-sharing.png) |

## Production architecture

```mermaid
flowchart TD
    Browser[React recorder] -->|Socket.IO audio| Server[Express and Socket.IO]
    Server -->|Audio chunks| Whisper[Groq Whisper]
    Whisper -->|Timed segments| Server
    Server <-->|Meetings and transcripts| DB[(MongoDB Atlas)]
    Server <-->|Summaries and embeddings| Gemini[Gemini]
```

Express serves the Vite build, handles React Router refreshes, and hosts `/api` and `/socket.io` on the same origin. The browser converts each audio source to 16 kHz mono PCM and streams it independently over authenticated Socket.IO. Express sends the audio in chunks to Groq and persists final segments in Atlas using Mongoose. When a meeting ends, background jobs use the saved transcript to generate summaries and action items with Gemini. If Gemini is unavailable, enabled heuristic analysis is clearly labelled.

The frontend uses React, TypeScript, Tailwind CSS, Radix UI, and TanStack Query. The backend uses Node.js, Express, TypeScript, Mongoose, and Socket.IO, with LangChain.js and Gemini for meeting Q&A. See the [API reference](https://meetease-9mjh.onrender.com/api/docs/) and [health endpoint](https://meetease-9mjh.onrender.com/api/health).

### Source map

- [Recording client](frontend/src/hooks/useMeetingSocket.ts) and [socket handlers](backend/src/sockets/index.ts) transport audio and events.
- [Meeting routes](backend/src/routes/meeting.routes.ts) apply access checks. [Summary sharing](backend/src/services/summaryShare.service.ts) provides a separate view for link recipients.
- [Retrieval service](backend/src/services/ai/rag.service.ts) and [chunk model](backend/src/models/MeetingRagChunk.ts) build and store the search index.

## Run locally

Use Node.js **24 LTS** (minimum **20.19**) and npm.

```sh
git clone https://github.com/ShubhTiwari11/MeetEase.git
cd MeetEase
npm ci
cp backend/.env.example backend/.env
# Use a running MongoDB at MONGODB_URI, or clear MONGODB_URI for the dev-only embedded database.
npm run dev
```

Open [localhost:5173](http://localhost:5173). The API runs on [localhost:4000](http://localhost:4000/api/docs/); Vite proxies API and Socket.IO requests during development. Register a local account to get started.

## Meeting Q&A with LangChain.js RAG

Opening **Ask AI** from a meeting summary (or the meeting's AI tab) calls `POST /api/meetings/:id/ai/chat`. The endpoint requires JWT authentication and meeting access, and answers use only the saved transcript:

1. LangChain.js `RecursiveCharacterTextSplitter` splits transcript segments into overlapping chunks (default 900 characters with 150 characters of overlap), preserving each chunk's segment ID, speaker and timestamp.
2. LangChain.js `GoogleGenerativeAIEmbeddings` creates vectors with Gemini (`gemini-embedding-001`, 768 dimensions by default).
3. Chunks and vectors are persisted in MongoDB (`MeetingRagChunk`) beside the transcript—no separate vector database is required. The index is reused while the transcript is unchanged and rebuilt automatically after transcript edits, speaker renames, or segment deletion.
4. For each question, the query embedding is compared against the meeting's stored chunks using cosine similarity, and the top matching chunks (default 6) are placed in a LangChain.js `ChatPromptTemplate` grounded prompt.
5. `ChatGoogleGenerativeAI` returns strict JSON with an answer and citations. Citations are verified against retrieved segments and anchored to stored speaker labels, timestamps and quotes. If the transcript does not support an answer, MeetEase replies **"I couldn't find that in this meeting's transcript."** with no citations.

If Gemini is unavailable or no key is configured, the existing labelled deterministic transcript-retrieval fallback remains available (subject to `ALLOW_HEURISTIC_AI`). RAG metadata is exposed in `GET /api/health` under `data.features.rag` (framework, embedding model, dimensions, chunk settings; no secrets).

### What the checks establish

A valid citation identifies a real segment. It cannot prove that every part of the answer follows from that segment. For decisions or deadlines, compare the answer with the quoted passage. The service ranks chunks in memory, so the work per query grows with the meeting length.

## Environment variables

Edit the ignored `backend/.env` locally. Set production values in the Render dashboard. Provider keys and credentials belong on the backend only.

| Setting | What to configure |
| :--- | :--- |
| Database | `MONGODB_URI` and optional `MONGODB_DB_NAME`. Production requires an external URI. |
| Sessions and public URL | `ACCESS_TOKEN_SECRET` and `REFRESH_TOKEN_SECRET` are generated locally if absent; production requires two distinct secrets of at least 32 characters. `FRONTEND_URL` is the browser origin and the base URL for shared links. |
| **Local Whisper** | Set `STT_PROVIDER=whisper`, install [whisper.cpp](https://github.com/ggml-org/whisper.cpp), and set `WHISPER_CLI_PATH` and `WHISPER_MODEL_PATH`. For example, download [`ggml-small.en.bin`](https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en.bin) into the ignored root `models/` directory. Audio is transcribed on the machine running Express. |
| **Hosted Groq Whisper** | Set `STT_PROVIDER=groq`, `GROQ_API_KEY`, and optionally `GROQ_TRANSCRIPTION_MODEL` (default `whisper-large-v3-turbo`). Express sends audio chunks to Groq; no local Whisper model is needed. |
| AI analysis and RAG | Set `LLM_PROVIDER=gemini` and `GEMINI_API_KEY` (the same key is used for chat and embeddings). `GEMINI_MODEL` defaults to `gemini-3.5-flash-lite`. Optional RAG tuning: `GEMINI_EMBEDDING_MODEL` (`gemini-embedding-001`), `GEMINI_EMBEDDING_DIMENSIONS` (`768`), `RAG_CHUNK_SIZE` (`900`), `RAG_CHUNK_OVERLAP` (`150`) and `RAG_TOP_K` (`6`). `ALLOW_HEURISTIC_AI` controls the labelled fallback. |
| Optional email | Local SMTP uses `EMAIL_PROVIDER=smtp` and the `SMTP_*` settings. Render can use `EMAIL_PROVIDER=brevo`, `BREVO_API_KEY`, and `BREVO_SENDER_EMAIL`. Email delivery is not configured on the public demo; copy the share link instead. |

See [`backend/.env.example`](backend/.env.example) for the full local template.

## Testing

The [five retrieval tests](backend/src/__tests__/rag.test.ts) cover chunk metadata, index reuse, cited answers, unsupported questions and access control. They use controlled inputs. Live model quality and latency require a separate evaluation.

```sh
npm test
npm run typecheck
npm run lint
npm run build
# Focused LangChain.js RAG tests (chunking, retrieval, grounding, auth, empty transcripts)
npm run test -w backend -- src/__tests__/rag.test.ts
# Optional browser tests: npx playwright install chromium && npm run test:e2e
```

To verify live RAG locally, put a Gemini key in `backend/.env` (`LLM_PROVIDER=gemini`), run `npm run dev`, create a meeting with a transcript, and ask a supported and an unsupported question in **Ask AI**. The supported answer should cite transcript timestamps; the unsupported question should return "I couldn't find that in this meeting's transcript." `GET /api/health` reports `data.features.rag.configured: true`.

## Deploy on Render

Use one Node.js web service at the repository root. Build with `npm ci --include=dev && npm run build` and start with `npm start`. Set `NODE_ENV=production`, `SERVE_FRONTEND=true`, the HTTPS `FRONTEND_URL`, MongoDB URI and both session secrets. For the hosted provider configuration, set `STT_PROVIDER=groq`, `GROQ_API_KEY`, `LLM_PROVIDER=gemini` and `GEMINI_API_KEY` in the service environment.

Check `GET /api/health` for database connectivity and configured providers, then try a short recording with synthetic speech. Inspect the transcript and verify a citation against the audio before sharing a link.

## Demo limits

- **Audio capture:** Requires HTTPS or localhost and browser permission. For tab audio, use desktop Chromium and enable **Share tab audio** in the picker. Source labels distinguish microphone from tab audio; they do not identify individual speakers.
- **Free tiers:** [Render Free](https://render.com/docs/free) can sleep after 15 minutes of inactivity. [Groq](https://console.groq.com/docs/rate-limits) and [Gemini](https://ai.google.dev/gemini-api/docs/rate-limits) enforce request and usage quotas; transcript updates, analysis, or RAG answers can be delayed or unavailable when limits are reached. The first question on a new or edited transcript also makes embedding requests before answering.
- **Storage:** Meeting data persists in Atlas. Uploaded audio is stored on Render’s ephemeral filesystem and may disappear on restarts, redeploys, or sleep.
