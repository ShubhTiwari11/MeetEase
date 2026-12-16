# MeetEase — Implementation Plan

> Status: all phases implemented. Verification results and known limitations are
> documented in the root `README.md`.

## 1. Repository inspection

- Working directory contained no files (no package.json, no source).
- No local `mongod` or Docker available on the build machine.
- Node 24 / npm 11 available.
- Decision: initialize a clean npm-workspace monorepo at the workspace root.

## 2. Architecture

```
Browser (React/Vite)
 ├─ Audio capture (getUserMedia + getDisplayMedia)
 │   ├─ AudioWorklet → 16 kHz mono PCM chunks (mic | system tagged separately)
 │   ├─ MediaRecorder → webm/m4a recording for download
 │   └─ Optional Web Speech API fallback (real browser STT, labelled)
 ├─ Socket.IO client (JWT auth)
 └─ REST client (fetch + refresh-token single flight)
          │
          ▼
Express API (TypeScript)
 ├─ Auth (JWT access + rotating refresh cookies)
 ├─ Meetings / transcripts / summaries / tasks / sharing / notifications
 ├─ AI layer
 │   ├─ STT provider abstraction → local Whisper (primary) | Web Speech relay | labelled mock
 │   └─ LLM provider abstraction → Gemini free tier (real) | labelled heuristic fallback
 ├─ Socket.IO gateway (rooms authorised per meeting)
 ├─ Storage abstraction (local disk / S3-ready interface)
 ├─ Background job runner (summaries, reminders, retention)
 └─ MongoDB via Mongoose (Atlas/self-hosted, or embedded dev server)
```

## 3. Phases

### Phase 1 — Foundation
- [x] Monorepo, lint/format/tsconfig, scripts
- [x] Mongo connection with embedded dev fallback
- [x] Models: User, Session, Meeting, TranscriptSegment, Speaker, MeetingSummary,
      ActionItem, MeetingInvitation, Notification, Folder, MeetingChatMessage
- [x] Auth: register, login, refresh rotation, logout, me, forgot/reset, change password
- [x] Auth middleware + ownership/role authorization
- [x] Dashboard + analytics API
- [x] App shell, theme system, UI primitives, auth pages, dashboard

### Phase 2 — Live capture & transcription
- [x] Meeting CRUD + start/stop + recording metadata
- [x] Audio capture (mic + display audio, separate worklets, clean teardown)
- [x] MediaRecorder archive upload + storage abstraction
- [x] Socket.IO auth/rooms + audio chunk pipeline + rate/payload limits
- [x] Local Whisper STT (whisper.cpp), Web Speech relay, labelled mock
- [x] Transcript persistence, dedupe, ordering, live UI, latency/connection state

### Phase 3 — AI layer
- [x] Summary generation with chunking/aggregation, retry, labelled provider fallback
- [x] Task extraction (LLM + deterministic heuristic fallback), task management UI
- [x] Speaker naming + diarization labels
- [x] Meeting detail, transcript editor/autosave/export, PDF/DOCX exports

### Phase 4 — Library, sharing, mid-meeting join
- [x] Search/filter/sort, folders, tags, archive, favourite, trash/restore/purge
- [x] Invitations (email/link, expiring, viewer/editor roles), participants page
- [x] Join ongoing meeting with context bundle (summary, decisions, tasks, transcript)
- [x] Permission checks on every read/write path

### Phase 5 — Advanced AI & notifications
- [x] Meeting chat with citations, cross-meeting search
- [x] Insights: topics, decisions, risks, follow-up email, agenda, digests, analytics
- [x] Notification centre + optional SMTP email + deadline reminders
- [x] Retention job

### Phase 6 — Polish & verification
- [x] Responsive layouts, animations, accessibility, error boundaries, empty states
- [x] Security audit (helmet, CORS, rate limits, upload validation, safe errors)
- [x] Vitest integration tests + Playwright critical journeys
- [x] Swagger docs, README, docker-compose, env examples

## 4. Key engineering decisions

| Decision | Rationale |
|---|---|
| Embedded persistent MongoDB for dev | No local mongod on build machine; real MongoDB binary, data survives restarts. Production uses `MONGODB_URI`. |
| Access token in memory, refresh in httpOnly cookie | Limits XSS token theft; refresh rotation with reuse detection. |
| Separate audio worklets per source | Prevents mixed/duplicated audio and keeps transcript segments attributable. |
| Provider adapters for STT/LLM | Swap Whisper/Gemini without touching controllers. |
| Heuristic local extraction fallback | Genuinely parses transcript (not fabricated), always labelled "heuristic"; never presented as an LLM result. |
| Web Speech API fallback | Provides real speech recognition without server keys, explicitly labelled as browser STT. |
| In-process job runner | Avoids Redis dependency for a single-node portfolio deployment; interface allows swap. |
