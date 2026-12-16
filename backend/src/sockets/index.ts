import { IncomingMessage, Server as HttpServer, ServerResponse } from 'node:http';
import { Server, Socket } from 'socket.io';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { tryVerifyAccessToken } from '../utils/tokens';
import { User } from '../models/User';
import { Meeting } from '../models/Meeting';
import { Speaker } from '../models/Speaker';
import { resolveMeetingAccess } from '../services/access.service';
import { persistSegment } from '../services/transcript.service';
import { fallbackSpeakerName } from '../utils/speaker';
import {
  getStreamingSTTProvider,
  STT_CONFIG_ERROR,
  STTSegment,
  StreamingSTTSession,
  sttStatus,
} from '../providers/stt';
import { meetingRoom, userRoom, setIO } from './registry';

interface SocketUser {
  id: string;
  name: string;
  role: 'user' | 'admin';
}

interface AudioSession {
  key: string;
  meetingId: string;
  source: 'mic' | 'system';
  offset: number;
  mode: 'server-stream' | 'mock';
  session: StreamingSTTSession;
  bytes: number;
  speakerNotified: Set<string>;
  /** Final segments whose database write is still in flight. */
  pendingPersists: Set<Promise<void>>;
}

interface PresenceEntry {
  id: string;
  name: string;
  role: 'owner' | 'editor' | 'viewer';
  sockets: number;
}

const presence = new Map<string, Map<string, PresenceEntry>>();
const audioSessions = new Map<string, Map<string, AudioSession>>();
const activeAudioSessions = new Set<AudioSession>();

const MAX_MESSAGE_BYTES = 512 * 1024;
const MAX_BYTES_PER_SECOND = 400 * 1024;
const MAX_PRODUCTION_AUDIO_SESSIONS = 12;

function closeAudioSession(audioSession: AudioSession) {
  audioSession.session.close();
  activeAudioSessions.delete(audioSession);
}

function getAudioMap(socketId: string): Map<string, AudioSession> {
  let map = audioSessions.get(socketId);
  if (!map) {
    map = new Map();
    audioSessions.set(socketId, map);
  }
  return map;
}

function addPresence(meetingId: string, entry: Omit<PresenceEntry, 'sockets'>) {
  let map = presence.get(meetingId);
  if (!map) {
    map = new Map();
    presence.set(meetingId, map);
  }
  const existing = map.get(entry.id);
  if (existing) existing.sockets += 1;
  else map.set(entry.id, { ...entry, sockets: 1 });
}

function removePresence(meetingId: string, userId: string): boolean {
  const map = presence.get(meetingId);
  if (!map) return false;
  const entry = map.get(userId);
  if (!entry) return false;
  entry.sockets -= 1;
  if (entry.sockets <= 0) {
    map.delete(userId);
    if (!map.size) presence.delete(meetingId);
    return true;
  }
  return false;
}

function presenceList(meetingId: string): PresenceEntry[] {
  return [...(presence.get(meetingId)?.values() || [])].map((p) => ({ ...p, sockets: undefined } as any));
}

export function initSocket(server: HttpServer): Server {
  const io = new Server(server, {
    cors: { origin: env.corsOrigins, credentials: true },
    maxHttpBufferSize: MAX_MESSAGE_BYTES,
    pingTimeout: 25_000,
    pingInterval: 20_000,
  });

  setIO(io);

  if (env.isProduction) {
    // Apply the allowlist to polling and WebSocket upgrades, including upgrades
    // of an existing polling connection. Clients without Origin still need JWT auth.
    io.engine.use((req: IncomingMessage, _res: ServerResponse, next: (error?: Error) => void) => {
      const { origin } = req.headers;
      next(origin && !env.corsOrigins.includes(origin) ? new Error('Origin is not allowed') : undefined);
    });
  }

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token as string | undefined;
      if (!token) return next(new Error('Authentication required'));
      const payload = tryVerifyAccessToken(token);
      if (!payload) return next(new Error('Session expired'));
      const user = await User.findById(payload.sub).select('_id name role');
      if (!user) return next(new Error('Account not found'));
      (socket.data as any).user = {
        id: String(user._id),
        name: user.name,
        role: user.role,
      } satisfies SocketUser;
      (socket.data as any).meetings = new Set<string>();
      (socket.data as any).rate = { windowStart: Date.now(), bytes: 0 };
      next();
    } catch {
      next(new Error('Authentication failed'));
    }
  });

  io.on('connection', (socket: Socket) => {
    const user = (socket.data as any).user as SocketUser;
    socket.join(userRoom(user.id));
    logger.debug(`[socket] connected ${user.id}`);

    socket.on('meeting:join', async (payload: { meetingId?: string }, ack?: (response?: unknown) => void) => {
      try {
        const meetingId = String(payload?.meetingId || '');
        const access = await resolveMeetingAccess(meetingId, user.id);
        if (!access) {
          ack?.({ ok: false, error: 'You do not have access to this meeting' });
          return;
        }
        if (!socket.connected) return;
        const meetings = (socket.data as any).meetings as Set<string>;
        if (!meetings.has(meetingId)) {
          socket.join(meetingRoom(meetingId));
          meetings.add(meetingId);
          addPresence(meetingId, { id: user.id, name: user.name, role: access.role });
          io.to(meetingRoom(meetingId)).emit('participant:joined', {
            meetingId,
            participant: { id: user.id, name: user.name, role: access.role },
            presence: presenceList(meetingId),
          });
        }
        ack?.({
          ok: true,
          role: access.role,
          meetingStatus: access.meeting.status,
          serverTime: Date.now(),
          presence: presenceList(meetingId),
          stt: sttStatus(),
        });
      } catch (err) {
        logger.warn('meeting:join failed', err);
        ack?.({ ok: false, error: 'Could not join the meeting room' });
      }
    });

    socket.on('meeting:leave', (payload: { meetingId?: string }) => {
      leaveMeeting(socket, String(payload?.meetingId || ''), user);
    });

    socket.on(
      'audio:start',
      async (
        payload: {
          meetingId?: string;
          source?: 'mic' | 'system';
          offsetSec?: number;
          sampleRate?: number;
          mock?: boolean;
          language?: string;
        },
        ack?: (response?: unknown) => void,
      ) => {
        try {
          const meetingId = String(payload?.meetingId || '');
          const source = payload?.source === 'system' ? 'system' : 'mic';
          const access = await resolveMeetingAccess(meetingId, user.id);
          if (!socket.connected) return;
          if (!access) {
            ack?.({ ok: false, error: 'You do not have access to this meeting' });
            return;
          }
          if (access.role === 'viewer') {
            ack?.({ ok: false, error: 'Viewers cannot stream audio' });
            return;
          }
          if (access.meeting.status !== 'recording') {
            ack?.({ ok: false, error: 'Start the meeting before streaming audio' });
            return;
          }

          const provider = getStreamingSTTProvider({ mock: Boolean(payload?.mock) });
          if (!provider) {
            ack?.({
              ok: false,
              error: STT_CONFIG_ERROR,
              stt: sttStatus(),
            });
            return;
          }

          const key = `${meetingId}:${source}`;
          const map = getAudioMap(socket.id);
          const previous = map.get(key);
          const sampleRate = Number(payload?.sampleRate ?? 16000);
          if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 48000 ||
            (env.isProduction && sampleRate !== 16000)) {
            ack?.({ ok: false, error: 'Unsupported audio sample rate.' });
            return;
          }
          if (env.isProduction && !previous && (map.size >= 2 || activeAudioSessions.size >= MAX_PRODUCTION_AUDIO_SESSIONS)) {
            ack?.({ ok: false, error: 'The transcription server is busy. Try starting this audio source again shortly.' });
            return;
          }
          if (previous) {
            closeAudioSession(previous);
            map.delete(key);
          }

          const offset = Math.min(Math.max(0, Number(payload?.offsetSec) || 0), 12 * 60 * 60);
          const audioSession: AudioSession = {
            key,
            meetingId,
            source,
            offset,
            mode: provider.id === 'mock' ? 'mock' : 'server-stream',
            bytes: 0,
            speakerNotified: new Set(),
            pendingPersists: new Set(),
            session: provider.createSession(
              {
                source,
                language: typeof payload?.language === 'string' && /^[a-z]{2,3}$/i.test(payload.language)
                  ? payload.language : undefined,
                sampleRate,
              },
              {
                onPartial: (segment) => handleSTT(socket, audioSession, segment, false, io),
                onFinal: (segment) => {
                  // Persisting is async. Track it so audio:stop can wait for
                  // every final segment to be written before acknowledging —
                  // otherwise the client can call /stop while segmentCount is
                  // still 0 and post-meeting analysis is skipped.
                  const write = handleSTT(socket, audioSession, segment, true, io);
                  audioSession.pendingPersists.add(write);
                  void write.finally(() => audioSession.pendingPersists.delete(write));
                },
                onError: (error) => {
                  socket.emit('transcript:error', {
                    meetingId,
                    source,
                    message: error.message,
                    recoverable: true,
                  });
                },
                onRecovered: () => {
                  if (map.get(key) === audioSession) {
                    socket.emit('transcript:state', { meetingId, source, state: 'connected' });
                  }
                },
                onClosed: () => {
                  if (map.has(key) && map.get(key) !== audioSession) return;
                  map.delete(key);
                  socket.emit('transcript:state', {
                    meetingId,
                    source,
                    state: 'closed',
                  });
                },
              },
            ),
          };
          map.set(key, audioSession);
          activeAudioSessions.add(audioSession);
          socket.emit('transcript:state', { meetingId, source, state: 'connected' });
          ack?.({
            ok: true,
            mode: audioSession.mode,
            provider: provider.id,
            diarization: provider.supportsDiarization,
            stt: sttStatus(),
          });
        } catch (err) {
          logger.warn('audio:start failed', err);
          ack?.({
            ok: false,
            error: env.isProduction || !(err instanceof Error) ? 'Could not start transcription' : err.message,
          });
        }
      },
    );

    socket.on(
      'audio:chunk',
      (payload: { meetingId?: string; source?: 'mic' | 'system'; data?: ArrayBuffer | Buffer }) => {
        const meetingId = String(payload?.meetingId || '');
        const source = payload?.source === 'system' ? 'system' : 'mic';
        const session = audioSessions.get(socket.id)?.get(`${meetingId}:${source}`);
        if (!session) return;

        const buffer = Buffer.isBuffer(payload?.data)
          ? payload.data
          : payload?.data instanceof ArrayBuffer
            ? Buffer.from(payload.data)
            : ArrayBuffer.isView(payload?.data)
              ? Buffer.from(payload.data as any)
              : null;
        if (!buffer || buffer.length === 0 || buffer.length % 2 !== 0) return;
        if (buffer.length > MAX_MESSAGE_BYTES) {
          socket.emit('transcript:error', {
            meetingId,
            source,
            message: 'Audio chunk exceeded the payload limit.',
            recoverable: true,
          });
          return;
        }

        const rate = (socket.data as any).rate as { windowStart: number; bytes: number };
        const now = Date.now();
        if (now - rate.windowStart > 1000) {
          rate.windowStart = now;
          rate.bytes = 0;
        }
        rate.bytes += buffer.length;
        if (rate.bytes > MAX_BYTES_PER_SECOND) {
          socket.emit('transcript:error', {
            meetingId,
            source,
            message: 'Audio rate limit reached. Reduce the capture sample rate.',
            recoverable: true,
          });
          return;
        }

        session.bytes += buffer.length;
        session.session.sendAudio(buffer);
      },
    );

    socket.on(
      'audio:stop',
      async (
        payload: { meetingId?: string; source?: 'mic' | 'system' },
        ack?: (response?: { ok: boolean; error?: string }) => void,
      ) => {
        const meetingId = String(payload?.meetingId || '');
        const source = payload?.source === 'system' ? 'system' : 'mic';
        const key = `${meetingId}:${source}`;
        const session = getAudioMap(socket.id).get(key);
        if (!session) {
          ack?.({ ok: true });
          return;
        }
        getAudioMap(socket.id).delete(key);
        try {
          socket.emit('transcript:state', { meetingId, source, state: 'processing' });
          await session.session.finish();
          // finish() waits for STT output but not for the async database
          // writes it triggered. Await those too so the client's subsequent
          // /stop sees the final segment count.
          await Promise.allSettled([...session.pendingPersists]);
          ack?.({ ok: true });
        } catch (err) {
          logger.warn('audio:stop finish failed', err);
          const message =
            !env.isProduction && err instanceof Error ? err.message : 'Could not finish transcription for this source.';
          socket.emit('transcript:error', { meetingId, source, message, recoverable: true });
          ack?.({ ok: false, error: message });
        } finally {
          closeAudioSession(session);
          socket.emit('transcript:state', { meetingId, source, state: 'stopped' });
        }
      },
    );

    socket.on('disconnect', () => {
      const sessions = audioSessions.get(socket.id);
      audioSessions.delete(socket.id);
      const meetings = ((socket.data as any).meetings as Set<string>) || new Set<string>();
      for (const meetingId of meetings) {
        leaveMeeting(socket, meetingId, user);
      }
      if (sessions) {
        for (const session of sessions.values()) {
          // Best-effort flush of buffered audio so an interrupted session
          // doesn't silently lose the last chunk.
          void session.session
            .finish()
            .catch((err) => logger.warn('disconnect finish failed', err))
            .finally(() => closeAudioSession(session));
        }
      }
    });
  });

  async function handleSTT(
    socket: Socket,
    audioSession: AudioSession,
    raw: STTSegment,
    isFinal: boolean,
    ioServer: Server,
  ) {
    const { meetingId, source, offset, mode } = audioSession;
    const startTime = raw.startTime + offset;
    const endTime = raw.endTime + offset;

    if (!isFinal) {
      ioServer.to(meetingRoom(meetingId)).emit('transcript:partial', {
        meetingId,
        source,
        speakerId: raw.speakerId,
        text: raw.text,
        startTime,
        endTime,
        confidence: raw.confidence,
        provider: audioSession.session.provider,
        at: Date.now(),
      });
      return;
    }

    if (mode === 'mock') {
      socket.emit('transcript:notice', {
        meetingId,
        source,
        level: 'warning',
        message: raw.text,
        provider: 'mock',
      });
      return;
    }

    const providerId = audioSession.session.provider;
    try {
      const result = await persistSegment({
        meetingId,
        speakerId: raw.speakerId,
        text: raw.text,
        startTime,
        endTime,
        confidence: raw.confidence,
        source: source === 'system' ? 'system' : 'mic',
        segmentKey: `${providerId}:${meetingId}:${source}:${startTime.toFixed(2)}:${endTime.toFixed(2)}:${raw.text
          .slice(0, 48)
          .replace(/\s/g, '_')}`,
      });
      if (!result.created || !result.segment) return;

      const segment = result.segment.toObject();
      ioServer.to(meetingRoom(meetingId)).emit('transcript:final', {
        meetingId,
        segment,
        source,
        provider: providerId,
        diarization: audioSession.session.supportsDiarization,
        persisted: true,
        at: Date.now(),
      });

      if (!audioSession.speakerNotified.has(raw.speakerId)) {
        audioSession.speakerNotified.add(raw.speakerId);
        const speakerDoc = await Speaker.findOne({
          meetingId,
          speakerId: raw.speakerId,
        })
          .select('displayName')
          .lean();
        ioServer.to(meetingRoom(meetingId)).emit('speaker:detected', {
          meetingId,
          speakerId: raw.speakerId,
          displayName: speakerDoc?.displayName || fallbackSpeakerName(raw.speakerId),
        });
      }
    } catch (err) {
      logger.warn('Failed to persist transcript segment', err);
      socket.emit('transcript:error', {
        meetingId,
        source,
        message: 'Transcript segment could not be saved.',
        recoverable: true,
      });
    }
  }

  function leaveMeeting(socket: Socket, meetingId: string, user: SocketUser) {
    if (!meetingId) return;
    const meetings = (socket.data as any).meetings as Set<string>;
    if (!meetings?.has(meetingId)) return;
    meetings.delete(meetingId);
    socket.leave(meetingRoom(meetingId));

    const sessions = audioSessions.get(socket.id);
    if (sessions) {
      for (const [key, session] of sessions) {
        if (session.meetingId === meetingId) {
          closeAudioSession(session);
          sessions.delete(key);
        }
      }
    }

    const fullyLeft = removePresence(meetingId, user.id);
    if (fullyLeft) {
      io.to(meetingRoom(meetingId)).emit('participant:left', {
        meetingId,
        userId: user.id,
        name: user.name,
        presence: presenceList(meetingId),
      });
    } else {
      io.to(meetingRoom(meetingId)).emit('participants:presence', {
        meetingId,
        presence: presenceList(meetingId),
      });
    }
  }

  void Meeting; // meeting lifecycle events are emitted from services
  return io;
}
