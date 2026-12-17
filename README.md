# MeetEase

MeetEase is a full-stack meeting assistant. It captures browser audio, transcribes it during the meeting, and turns the saved transcript into a summary, decisions, and trackable action items.

**[Live demo](https://meetease-9mjh.onrender.com)** · [Screenshots](#screenshots) · [Architecture](#production-architecture) · [Run locally](#run-locally)

> The demo runs on Render Free. The first visit after a period of inactivity may take about a minute.

## What you can do

- **Record and transcribe:** Capture the microphone, a shared browser tab, or both. See timestamped transcript segments as they arrive, with separate microphone and tab audio labels.
- **Review and follow up:** Generate editable Gemini summaries with decisions, open questions, and transcript references. Extract action items with assignees and deadlines when supported by the conversation, then update their status and priority.
- **Find past meetings:** Browse meeting history, organize meetings with folders and tags, search transcripts, or ask questions about saved meetings with citations.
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
flowchart LR
    Browser["React SPA · Vite · TypeScript"]
    Render["Render web service · Node.js · Express · Socket.IO"]
    Atlas[("MongoDB Atlas")]
    Groq["Groq · Whisper Large V3 Turbo"]
    Gemini["Google Gemini"]
    Browser <-->|HTTPS / REST · WebSocket audio and events| Render
    Render <-->|Users, meetings, transcripts, summaries, tasks| Atlas
    Render <-->|Audio chunks and timed transcript segments| Groq
    Render <-->|Saved transcript and structured analysis| Gemini
```

Express serves the Vite build, handles React Router refreshes, and hosts `/api` and `/socket.io` on the same origin. The browser converts each audio source to 16 kHz mono PCM and streams it independently over authenticated Socket.IO. Express sends the audio in chunks to Groq and persists final segments in Atlas using Mongoose. When a meeting ends, background jobs use the saved transcript to generate summaries and action items with Gemini. If Gemini is unavailable, enabled heuristic analysis is clearly labelled.

The frontend uses React, TypeScript, Tailwind CSS, Radix UI, and TanStack Query. The backend uses Node.js, Express, TypeScript, Mongoose, and Socket.IO. See the [API reference](https://meetease-9mjh.onrender.com/api/docs/) and [health endpoint](https://meetease-9mjh.onrender.com/api/health).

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

### Environment variables

Edit the ignored `backend/.env` locally. Set production values in the Render dashboard. Provider keys and credentials belong on the backend only.

| Setting | What to configure |
| :--- | :--- |
| Database | `MONGODB_URI` and optional `MONGODB_DB_NAME`. Production requires an external URI. |
| Sessions and public URL | `ACCESS_TOKEN_SECRET` and `REFRESH_TOKEN_SECRET` are generated locally if absent; production requires two distinct secrets of at least 32 characters. `FRONTEND_URL` is the browser origin and the base URL for shared links. |
| **Local Whisper** | Set `STT_PROVIDER=whisper`, install [whisper.cpp](https://github.com/ggml-org/whisper.cpp), and set `WHISPER_CLI_PATH` and `WHISPER_MODEL_PATH`. For example, download [`ggml-small.en.bin`](https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en.bin) into the ignored root `models/` directory. Audio is transcribed on the machine running Express. |
| **Hosted Groq Whisper** | Set `STT_PROVIDER=groq`, `GROQ_API_KEY`, and optionally `GROQ_TRANSCRIPTION_MODEL` (default `whisper-large-v3-turbo`). Express sends audio chunks to Groq; no local Whisper model is needed. |
| AI analysis | Set `LLM_PROVIDER=gemini` and `GEMINI_API_KEY`. `GEMINI_MODEL` defaults to `gemini-3.5-flash-lite`; `ALLOW_HEURISTIC_AI` controls the labelled fallback. |
| Optional email | Local SMTP uses `EMAIL_PROVIDER=smtp` and the `SMTP_*` settings. Render can use `EMAIL_PROVIDER=brevo`, `BREVO_API_KEY`, and `BREVO_SENDER_EMAIL`. Email delivery is not configured on the public demo; copy the share link instead. |

See [`backend/.env.example`](backend/.env.example) for the full local template.

```sh
npm test
npm run typecheck
npm run lint
npm run build
# Optional browser tests: npx playwright install chromium && npm run test:e2e
```

## Demo limits

- **Audio capture:** Requires HTTPS or localhost and browser permission. For tab audio, use desktop Chromium and enable **Share tab audio** in the picker. Source labels distinguish microphone from tab audio; they do not identify individual speakers.
- **Free tiers:** [Render Free](https://render.com/docs/free) can sleep after 15 minutes of inactivity. [Groq](https://console.groq.com/docs/rate-limits) and [Gemini](https://ai.google.dev/gemini-api/docs/rate-limits) enforce request and usage quotas; transcript updates or analysis can be delayed or unavailable when limits are reached.
- **Storage:** Meeting data persists in Atlas. Uploaded audio is stored on Render’s ephemeral filesystem and may disappear on restarts, redeploys, or sleep.
