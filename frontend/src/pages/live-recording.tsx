import * as React from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  AudioLines,
  CheckCircle2,
  CircleStop,
  Headphones,
  Info,
  Mic,
  MicOff,
  MonitorUp,
  Pause,
  Play,
  Radio,
  Settings2,
  Users,
  Volume2,
  Waves,
  Wand2,
} from 'lucide-react';
import { api } from '@/lib/api';
import { connectSocket, getSocket } from '@/lib/socket';
import {
  describeCaptureError,
  getCaptureSupport,
  hasLiveAudioTrack,
  listMicrophones,
  requestMicrophone,
  requestSystemAudio,
  startPcmCapture,
  stopMediaStream,
  type PcmCapture,
} from '@/lib/audio';
import { mergeSegmentInOrder } from '@/lib/transcript';
import { useAuthStore } from '@/store/auth';
import { useToast } from '@/components/ui/toast';
import { useMeetingRoom, type Presence } from '@/hooks/useMeetingSocket';
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Field,
  Input,
  Skeleton,
  Switch,
  Tooltip,
} from '@/components/ui';
import { FeatureNotice, LiveDot, PageHeader, SourceBadge, StatusBadge } from '@/components/common';
import { cn, formatClock, relativeTime, titleCase } from '@/lib/utils';
import type { Meeting, Segment } from '@/lib/types';

type CaptureSource = 'mic' | 'system';
type SourceStatus = 'idle' | 'connecting' | 'connected' | 'muted' | 'paused' | 'disconnected' | 'error';

interface SourceState {
  status: SourceStatus;
  detail?: string;
}

const IDLE_SOURCES: Record<CaptureSource, SourceState> = {
  mic: { status: 'idle' },
  system: { status: 'idle' },
};
const STT_UNAVAILABLE = 'Server transcription is not configured. Check the server speech-to-text settings.';

interface Notice {
  id: number;
  text: string;
  level: 'info' | 'warning' | 'error';
}

function LevelMeter({ value, tone = 'primary' }: { value: number; tone?: 'primary' | 'accent' }) {
  const bars = 16;
  return (
    <div className="flex h-6 items-center gap-[3px]">
      {Array.from({ length: bars }).map((_, index) => {
        const active = value * bars > index;
        return (
          <span
            key={index}
            className={cn(
              'w-1 rounded-full transition-all duration-75',
              active
                ? tone === 'accent'
                  ? 'bg-accent'
                  : index > bars * 0.75
                    ? 'bg-destructive'
                    : 'bg-primary'
                : 'bg-muted',
            )}
            style={{ height: `${Math.min(100, 22 + index * 5)}%` }}
          />
        );
      })}
    </div>
  );
}

function recorderMimeType(): string {
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  return candidates.find((type) => MediaRecorder.isTypeSupported?.(type)) || '';
}

const SOURCE_STATUS_COPY: Record<SourceStatus, { label: string; tone: string }> = {
  idle: { label: 'Not started', tone: 'text-muted-foreground' },
  connecting: { label: 'Connecting…', tone: 'text-warning' },
  connected: { label: 'Recording', tone: 'text-success' },
  muted: { label: 'Muted', tone: 'text-muted-foreground' },
  paused: { label: 'Paused', tone: 'text-warning' },
  disconnected: { label: 'Disconnected', tone: 'text-destructive' },
  error: { label: 'Error', tone: 'text-destructive' },
};

function SourceStatusLine({ state }: { state: SourceState }) {
  const copy = SOURCE_STATUS_COPY[state.status];
  return (
    <div className="mt-2 flex items-start gap-1.5">
      <span className={cn('mt-1 h-1.5 w-1.5 shrink-0 rounded-full', state.status === 'connected' ? 'bg-success' : state.status === 'connecting' || state.status === 'paused' ? 'bg-warning' : state.status === 'error' || state.status === 'disconnected' ? 'bg-destructive' : 'bg-muted-foreground')} />
      <div className="min-w-0">
        <p className={cn('text-[10px] font-medium', copy.tone)}>{copy.label}</p>
        {state.detail && (
          <p className={cn('text-[10px] leading-4', state.status === 'error' || state.status === 'disconnected' ? 'text-destructive/90' : 'text-muted-foreground')}>
            {state.detail}
          </p>
        )}
      </div>
    </div>
  );
}

export function LiveRecordingPage() {
  const [searchParams] = useSearchParams();
  const meetingIdParam = searchParams.get('meeting');
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const user = useAuthStore((state) => state.user);

  const health = useQuery({ queryKey: ['health'], queryFn: () => api.health(), staleTime: 60_000 });
  const speech = health.data?.features.speech;
  const serverStt = Boolean(speech?.configured);
  const llmConfigured = health.data?.features.llm?.configured;

  const existing = useQuery({
    queryKey: ['meeting', meetingIdParam, 'record'],
    queryFn: () => api.getMeeting(meetingIdParam!),
    enabled: Boolean(meetingIdParam),
  });

  const [meeting, setMeeting] = React.useState<Meeting | null>(null);
  const [title, setTitle] = React.useState('');
  const [phase, setPhase] = React.useState<'setup' | 'live' | 'stopping'>('setup');
  const [micEnabled, setMicEnabled] = React.useState(true);
  const [systemEnabled, setSystemEnabled] = React.useState(false);
  const [micId, setMicId] = React.useState('');
  const [devices, setDevices] = React.useState<MediaDeviceInfo[]>([]);
  const [testStream, setTestStream] = React.useState<MediaStream | null>(null);
  const [micLevel, setMicLevel] = React.useState(0);
  const [levels, setLevels] = React.useState({ mic: 0, system: 0 });
  const [muted, setMuted] = React.useState({ mic: false, system: false });
  const [segments, setSegments] = React.useState<Segment[]>([]);
  const [partials, setPartials] = React.useState<Record<CaptureSource, string>>({ mic: '', system: '' });
  const [speakerNames, setSpeakerNames] = React.useState<Record<string, string>>({});
  const [notices, setNotices] = React.useState<Notice[]>([]);
  const [presence, setPresence] = React.useState<Presence[]>([]);
  const [elapsed, setElapsed] = React.useState(0);
  const [starting, setStarting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [connectionState, setConnectionState] = React.useState<'idle' | 'connecting' | 'live'>('idle');
  const [recordingSaved, setRecordingSaved] = React.useState(false);
  const [sources, setSources] = React.useState<CaptureSource[]>([]);
  const [sourceStates, setSourceStates] = React.useState<Record<CaptureSource, SourceState>>(IDLE_SOURCES);
  const [paused, setPaused] = React.useState(false);

  const meetingRef = React.useRef<Meeting | null>(null);
  const captureSupport = React.useMemo(() => getCaptureSupport(), []);
  const startedAtRef = React.useRef(0);
  const pausedMsRef = React.useRef(0);
  const pauseStartedRef = React.useRef(0);
  const noticeId = React.useRef(0);
  const capturesRef = React.useRef<{ mic?: PcmCapture; system?: PcmCapture }>({});
  const streamsRef = React.useRef<{ mic?: MediaStream; system?: MediaStream }>({});
  const recorderRef = React.useRef<{ recorder: MediaRecorder; chunks: Blob[]; context: AudioContext } | null>(null);
  const testCleanup = React.useRef<(() => void) | null>(null);
  const transcriptEndRef = React.useRef<HTMLDivElement | null>(null);
  const sourcesRef = React.useRef<CaptureSource[]>([]);

  const setSourceState = React.useCallback((source: CaptureSource, next: SourceState) => {
    setSourceStates((prev) => ({ ...prev, [source]: next }));
  }, []);

  const activeElapsedMs = React.useCallback(() => {
    const now = Date.now();
    const livePause = paused ? now - pauseStartedRef.current : 0;
    return Math.max(0, now - startedAtRef.current - pausedMsRef.current - livePause);
  }, [paused]);

  React.useEffect(() => {
    if (existing.data?.meeting && !meetingRef.current) {
      setMeeting(existing.data.meeting);
      meetingRef.current = existing.data.meeting;
      setTitle(existing.data.meeting.title);
    }
  }, [existing.data]);

  const pushNotice = React.useCallback((text: string, level: Notice['level'] = 'info') => {
    setNotices((prev) => [...prev.slice(-4), { id: ++noticeId.current, text, level }]);
  }, []);

  const mergeSegment = React.useCallback((segment: Segment) => {
    setSegments((prev) => mergeSegmentInOrder(prev, segment));
    setPartials((prev) => ({ ...prev, [segment.source === 'system' ? 'system' : 'mic']: '' }));
  }, []);

  const releaseCapturesAndStreams = React.useCallback(() => {
    Object.values(capturesRef.current).forEach((capture) => capture?.stop());
    capturesRef.current = {};
    Object.values(streamsRef.current).forEach((stream) => stopMediaStream(stream));
    streamsRef.current = {};
  }, []);

  const { joined, joinError } = useMeetingRoom(
    meeting?._id,
    {
      onPartial: (payload) => {
        setPartials((prev) => ({ ...prev, [payload.source]: payload.text }));
        if (payload.source === 'mic') setConnectionState('live');
      },
      onFinal: (payload) => {
        mergeSegment(payload.segment as Segment);
        setConnectionState('live');
      },
      onTranscriptError: (payload) => {
        const source = payload.source === 'system' ? 'system' : 'mic';
        setSourceState(source, { status: 'error', detail: payload.message });
        pushNotice(payload.message, 'error');
      },
      onTranscriptNotice: (payload) => {
        pushNotice(payload.message, payload.level === 'warning' ? 'warning' : 'info');
      },
      onTranscriptState: (payload) => {
        const source = payload.source === 'system' ? 'system' : 'mic';
        if (payload.state === 'connected') {
          setConnectionState('live');
          setSourceState(source, { status: muted[source] ? 'muted' : paused ? 'paused' : 'connected' });
        } else if (payload.state === 'processing') {
          setSourceState(source, { status: 'connecting', detail: 'Transcribing the final audio…' });
        } else if (payload.state === 'error') {
          setSourceState(source, { status: 'error', detail: 'The transcription stream reported an error.' });
        } else if (payload.state === 'closed' || payload.state === 'stopped') {
          setSourceState(source, { status: 'disconnected', detail: 'Transcription finished.' });
        }
      },
      onSpeaker: (payload) => {
        setSpeakerNames((prev) => ({ ...prev, [payload.speakerId]: payload.displayName }));
      },
      onPresence: (next) => setPresence(next),
      onSummary: (payload) => {
        if (payload.status === 'ready') {
          toast.success('AI analysis ready', 'Your summary and action items are available.');
        }
      },
    },
    { enabled: Boolean(meeting?._id) },
  );

  React.useEffect(() => {
    if (joined && phase === 'live') setConnectionState('live');
  }, [joined, phase]);

  React.useEffect(() => {
    if (!meetingIdParam || !meeting?._id) return;
    if (segments.length > 0) return;
    api
      .transcript(meeting._id, { limit: 300 })
      .then((data) => {
        setSegments(data.segments);
        const names: Record<string, string> = {};
        for (const speaker of data.speakers) names[speaker.speakerId] = speaker.displayName;
        setSpeakerNames((prev) => ({ ...names, ...prev }));
      })
      .catch(() => undefined);
  }, [meetingIdParam, meeting?._id, segments.length]);

  React.useEffect(() => {
    if (phase !== 'live') return;
    const tick = () => {
      const now = Date.now();
      const livePause = paused ? now - pauseStartedRef.current : 0;
      setElapsed(Math.max(0, (now - startedAtRef.current - pausedMsRef.current - livePause) / 1000));
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [phase, paused]);

  React.useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [segments.length, partials.mic, partials.system]);

  React.useEffect(() => {
    return () => {
      testCleanup.current?.();
      releaseCapturesAndStreams();
      const recorder = recorderRef.current;
      if (recorder && recorder.recorder.state !== 'inactive') {
        try {
          recorder.recorder.stop();
        } catch {
          // ignore
        }
      }
      void recorder?.context.close().catch(() => undefined);
      recorderRef.current = null;
    };
  }, [releaseCapturesAndStreams]);

  const refreshDevices = async () => {
    try {
      const list = await listMicrophones();
      setDevices(list);
    } catch {
      // listing can fail before permission; ignore
    }
  };

  React.useEffect(() => {
    void refreshDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', refreshDevices);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', refreshDevices);
  }, []);

  const testMicrophone = async () => {
    setError(null);
    testCleanup.current?.();
    testStream?.getTracks().forEach((track) => track.stop());
    setTestStream(null);
    try {
      const stream = await requestMicrophone(micId || undefined);
      setTestStream(stream);
      await refreshDevices();
      const context = new AudioContext();
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Float32Array(analyser.fftSize);
      let raf = 0;
      const read = () => {
        analyser.getFloatTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
        setMicLevel(Math.min(1, Math.sqrt(sum / data.length) * 4.2));
        raf = requestAnimationFrame(read);
      };
      read();
      testCleanup.current = () => {
        cancelAnimationFrame(raf);
        stream.getTracks().forEach((track) => track.stop());
        void context.close().catch(() => undefined);
        setMicLevel(0);
      };
    } catch (err) {
      setError(describeCaptureError(err, 'microphone'));
    }
  };

  const openSource = async (source: CaptureSource) => {
    const stream = streamsRef.current[source];
    const currentMeeting = meetingRef.current;
    if (!stream || !hasLiveAudioTrack(stream) || !currentMeeting) {
      setSourceState(source, {
        status: 'disconnected',
        detail: 'No live audio track is available for this source.',
      });
      return;
    }

    // Never run two PCM captures for the same source (prevents duplicate audio).
    capturesRef.current[source]?.stop();
    delete capturesRef.current[source];

    setSourceState(source, { status: 'connecting' });
    try {
      const socket = getSocket();
      const socketId = socket.id;
      const capture = await startPcmCapture(stream, {
        onLevel: (level) => setLevels((prev) => ({ ...prev, [source]: level })),
        onChunk: (chunk) => {
          if (!socket.connected || socket.id !== socketId) return;
          socket.emit('audio:chunk', {
            meetingId: currentMeeting._id,
            source,
            data: chunk,
          });
        },
      });
      if (!socket.connected || socket.id !== socketId || streamsRef.current[source] !== stream) {
        capture.stop();
        return;
      }
      capturesRef.current[source] = capture;
      capture.setPaused(paused);
      capture.setMuted(muted[source]);
      const track = stream.getAudioTracks()[0];
      setSourceState(source, {
        status: muted[source] ? 'muted' : paused ? 'paused' : 'connected',
        detail: track?.label || (source === 'system' ? 'Shared tab audio' : 'Microphone audio'),
      });

      // Watch every track: Chromium keeps a video track alongside tab audio,
      // and ending the share (browser "Stop sharing") must be reported for
      // both audio-only and video+audio shares.
      let endedHandled = false;
      const handleEnded = () => {
        if (endedHandled) return;
        endedHandled = true;
        capturesRef.current[source]?.stop();
        delete capturesRef.current[source];
        delete streamsRef.current[source];
        stopMediaStream(stream);
        setLevels((prev) => ({ ...prev, [source]: 0 }));
        setSourceState(source, {
          status: 'disconnected',
          detail:
            source === 'system'
              ? 'Screen/tab sharing ended. Re-share the Google Meet tab with audio to capture meeting audio again.'
              : 'The microphone track ended. Reconnect a microphone to continue.',
        });
        pushNotice(
          source === 'system'
            ? 'Meeting audio sharing stopped. You are no longer capturing the other participants.'
            : 'Microphone disconnected. Audio from this device has stopped.',
          'warning',
        );
      };
      stream.getTracks().forEach((item) => {
        if (item.readyState === 'ended') {
          handleEnded();
          return;
        }
        item.onended = handleEnded;
      });
    } catch (err) {
      capturesRef.current[source]?.stop();
      delete capturesRef.current[source];
      const message = describeCaptureError(err, source === 'system' ? 'system' : 'microphone');
      setSourceState(source, { status: 'error', detail: message });
      pushNotice(message, 'error');
    }
  };

  const startAudioSession = async (source: CaptureSource) => {
    const currentMeeting = meetingRef.current;
    if (!currentMeeting) return;

    if (!serverStt) {
      const message = speech?.limitation || STT_UNAVAILABLE;
      setSourceState(source, { status: 'error', detail: message });
      pushNotice(message, 'error');
      return;
    }

    const socket = getSocket();
    const offsetSec = Math.max(0, activeElapsedMs() / 1000);

    setSourceState(source, { status: 'connecting' });
    await new Promise<void>((resolve) => {
      socket.timeout(8000).emit(
        'audio:start',
        {
          meetingId: currentMeeting._id,
          source,
          offsetSec,
          sampleRate: 16000,
        },
        async (error: Error | null, ack?: {
          ok: boolean;
          mode?: string;
          error?: string;
          message?: string;
          provider?: string;
        }) => {
          try {
            if (!ack?.ok) {
              const message = error
                ? 'The server did not confirm transcription. Check the connection.'
                : ack?.error || ack?.message || 'Could not start server transcription.';
              setSourceState(source, { status: 'error', detail: message });
              pushNotice(message, 'error');
              return;
            }
            await openSource(source);
            capturesRef.current[source]?.setMuted(muted[source]);
            if (ack.mode === 'mock') {
              pushNotice(
                'Mock transcription is enabled on the server — no speech will be transcribed.',
                'warning',
              );
            }
          } finally {
            resolve();
          }
        },
      );
    });
  };

  const startAudioSessionRef = React.useRef(startAudioSession);
  startAudioSessionRef.current = startAudioSession;
  React.useEffect(() => {
    if (phase !== 'live') return;
    const socket = getSocket();
    const resume = () => {
      for (const source of sourcesRef.current) {
        if (streamsRef.current[source]) void startAudioSessionRef.current(source);
      }
    };
    const disconnect = () => {
      setConnectionState('connecting');
      for (const source of sourcesRef.current) {
        capturesRef.current[source]?.stop();
        delete capturesRef.current[source];
        if (streamsRef.current[source]) {
          setSourceState(source, { status: 'disconnected', detail: 'Reconnecting to transcription…' });
        }
      }
      pushNotice('Transcription disconnected. Audio from the gap may be missing from the transcript.', 'warning');
    };
    socket.on('connect', resume);
    socket.on('disconnect', disconnect);
    if (socket.connected) resume();
    else connectSocket();
    return () => {
      socket.off('connect', resume);
      socket.off('disconnect', disconnect);
    };
  }, [phase, pushNotice, setSourceState]);

  const beginRecording = async () => {
    setError(null);
    if (!serverStt) {
      setError(speech?.limitation || STT_UNAVAILABLE);
      return;
    }
    setStarting(true);
    try {
      let current = meeting;
      if (!current) {
        current = await api.createMeeting({ title: title.trim() || undefined });
      }
      if (current.status === 'completed' || current.status === 'archived' || current.status === 'processing') {
        throw new Error('This meeting has already ended. Create a new meeting to record again.');
      }
      if (current.status !== 'recording') {
        current = await api.startMeeting(current._id);
      }

      setMeeting(current);
      meetingRef.current = current;
      startedAtRef.current = current.startedAt ? new Date(current.startedAt).getTime() : Date.now();
      pausedMsRef.current = 0;
      pauseStartedRef.current = 0;
      setPaused(false);
      setElapsed(0);

      const acquisitionErrors: string[] = [];
      if (micEnabled) {
        try {
          const stream = await requestMicrophone(micId || undefined);
          streamsRef.current.mic = stream;
        } catch (err) {
          const message = err instanceof Error ? err.message : describeCaptureError(err, 'microphone');
          acquisitionErrors.push(message);
          setSourceState('mic', { status: 'error', detail: message });
          pushNotice(message, 'warning');
        }
      }
      if (systemEnabled) {
        try {
          const stream = await requestSystemAudio();
          streamsRef.current.system = stream;
        } catch (err) {
          const message = err instanceof Error ? err.message : describeCaptureError(err, 'system');
          acquisitionErrors.push(message);
          setSourceState('system', { status: 'error', detail: message });
          pushNotice(
            `${message}${streamsRef.current.mic ? ' The microphone will still record.' : ''}`,
            'warning',
          );
        }
      }
      // Never start a source without a live audio track (e.g. the user shared
      // a tab/window but left "Share tab audio" unchecked).
      (['mic', 'system'] as CaptureSource[]).forEach((source) => {
        const stream = streamsRef.current[source];
        if (stream && !hasLiveAudioTrack(stream)) {
          stopMediaStream(stream);
          delete streamsRef.current[source];
          const message = 'The audio track ended before recording started.';
          acquisitionErrors.push(message);
          setSourceState(source, { status: 'error', detail: message });
        }
      });
      const activeStreams = (['mic', 'system'] as CaptureSource[])
        .map((source) => streamsRef.current[source])
        .filter((stream): stream is MediaStream => Boolean(stream));
      if (!activeStreams.length) {
        throw new Error(
          acquisitionErrors[0] ||
            'No audio source could be started. Enable the microphone or share the Google Meet tab with audio.',
        );
      }

      try {
        if (typeof MediaRecorder !== 'undefined' && activeStreams.length) {
          const context = new AudioContext();
          if (context.state === 'suspended') await context.resume().catch(() => undefined);
          const destination = context.createMediaStreamDestination();
          // Mix without clipping: lower per-source gain when summing independent
          // captures, then limit the combined signal before recording.
          const limiter = context.createDynamicsCompressor();
          limiter.threshold.value = -3;
          limiter.knee.value = 6;
          limiter.ratio.value = 12;
          limiter.attack.value = 0.003;
          limiter.release.value = 0.25;
          limiter.connect(destination);
          activeStreams.forEach((stream) => {
            const sourceNode = context.createMediaStreamSource(stream);
            const gain = context.createGain();
            gain.gain.value = activeStreams.length > 1 ? 0.7 : 1;
            sourceNode.connect(gain).connect(limiter);
          });
          const mimeType = recorderMimeType();
          const recorder = new MediaRecorder(destination.stream, mimeType ? { mimeType } : undefined);
          const chunks: Blob[] = [];
          recorder.ondataavailable = (event) => {
            if (event.data.size > 0) chunks.push(event.data);
          };
          recorder.start(2000);
          recorderRef.current = { recorder, chunks, context };
        }
      } catch {
        pushNotice('Audio recording could not be initialised. Live transcription will still work.', 'warning');
      }

      setPhase('live');
      setConnectionState('connecting');
      // Only sources that actually produced a live audio stream are recorded
      // and shown in the live source indicators.
      const nextSources: CaptureSource[] = (['mic', 'system'] as CaptureSource[]).filter((source) =>
        Boolean(streamsRef.current[source]),
      );
      sourcesRef.current = nextSources;
      setSources(nextSources);
      setSourceStates(() => {
        const next = { ...IDLE_SOURCES };
        nextSources.forEach((source) => {
          next[source] = { status: 'connecting' };
        });
        return next;
      });

      if (!joined && joinError) {
        pushNotice(joinError, 'warning');
      }
    } catch (err) {
      releaseCapturesAndStreams();
      const recorder = recorderRef.current;
      if (recorder) {
        try {
          if (recorder.recorder.state !== 'inactive') recorder.recorder.stop();
        } catch {
          // ignore
        }
        void recorder.context.close().catch(() => undefined);
        recorderRef.current = null;
      }
      setError(err instanceof Error ? err.message : 'Could not start recording.');
      setPhase('setup');
    } finally {
      setStarting(false);
    }
  };

  const stopRecording = async () => {
    const current = meetingRef.current;
    if (!current) return;
    setPhase('stopping');
    const durationMs = activeElapsedMs();

    const socket = getSocket();
    // Stop capture first so no new chunks arrive, then ask the server to
    // flush/process any buffered audio (important for local Whisper chunks).
    for (const source of sourcesRef.current) {
      capturesRef.current[source]?.stop();
      delete capturesRef.current[source];
    }
    const flushed = socket.connected ? await Promise.all(
      sourcesRef.current.map(
        (source) =>
          new Promise<boolean>((resolve) => {
            socket.timeout(speech?.provider === 'groq' ? 25000 : 15000).emit(
              'audio:stop',
              { meetingId: current._id, source },
              (error: Error | null, ack?: { ok: boolean }) => resolve(!error && Boolean(ack?.ok)),
            );
          }),
      ),
    ) : [false];
    if (!flushed.every(Boolean)) {
      toast.info('Final transcription could not be confirmed', 'Some audio may be missing from the transcript.');
    }

    Object.values(streamsRef.current).forEach((stream) => stopMediaStream(stream));
    streamsRef.current = {};

    let recordedBlob: Blob | null = null;
    const recorder = recorderRef.current;
    if (recorder) {
      recordedBlob = await new Promise<Blob | null>((resolve) => {
        const finish = () => {
          const blob = new Blob(recorder.chunks, { type: recorder.recorder.mimeType || 'audio/webm' });
          resolve(blob.size > 1024 ? blob : null);
        };
        recorder.recorder.onstop = finish;
        try {
          if (recorder.recorder.state !== 'inactive') recorder.recorder.stop();
          else finish();
        } catch {
          resolve(null);
        }
      });
      void recorder.context.close().catch(() => undefined);
      recorderRef.current = null;
    }

    try {
      const stopped = await api.stopMeeting(current._id, {
        durationMs,
        channels: sourcesRef.current.length ? sourcesRef.current : ['mic'],
      });

      if (recordedBlob) {
        try {
          await api.uploadRecording(current._id, recordedBlob, {
            durationMs,
            channels: sourcesRef.current.length ? sourcesRef.current : ['mic'],
          });
          setRecordingSaved(true);
        } catch (err) {
          pushNotice(
            err instanceof Error ? `Meeting ended, but the audio file was not saved: ${err.message}` : 'Audio file was not saved.',
            'warning',
          );
        }
      }

      await queryClient.invalidateQueries({ queryKey: ['meetings'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      toast.success(
        'Recording stopped',
        stopped.summaryStatus === 'processing'
          ? 'Transcript saved. Summary and action items are processing in the background.'
          : 'No final transcript segments were captured, so no AI summary will be generated.',
      );
      navigate(`/meetings/${current._id}`);
    } catch (err) {
      toast.error('Could not stop the meeting', err instanceof Error ? err.message : undefined);
      setPhase('live');
    }
  };

  const toggleMute = (source: CaptureSource) => {
    const nextMuted = !muted[source];
    setMuted((prev) => ({ ...prev, [source]: nextMuted }));
    capturesRef.current[source]?.setMuted(nextMuted);
    streamsRef.current[source]?.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    setSourceStates((prev) => {
      const current = prev[source];
      if (current.status === 'error' || current.status === 'disconnected') return prev;
      return {
        ...prev,
        [source]: {
          status: paused ? 'paused' : nextMuted ? 'muted' : 'connected',
          detail: current.detail,
        },
      };
    });
  };

  const togglePause = () => {
    if (phase !== 'live') return;
    if (!paused) {
      pauseStartedRef.current = Date.now();
      setPaused(true);
      Object.values(capturesRef.current).forEach((capture) => capture?.setPaused(true));
      setSourceStates((prev) => {
        const next = { ...prev };
        (Object.keys(next) as CaptureSource[]).forEach((source) => {
          if (next[source].status === 'connected' || next[source].status === 'muted') {
            next[source] = { status: 'paused', detail: next[source].detail };
          }
        });
        return next;
      });
      pushNotice('Recording paused. No audio is being captured or transcribed.', 'info');
      return;
    }

    pausedMsRef.current += Math.max(0, Date.now() - pauseStartedRef.current);
    pauseStartedRef.current = 0;
    setPaused(false);
    Object.values(capturesRef.current).forEach((capture) => capture?.setPaused(false));
    setSourceStates((prev) => {
      const next = { ...prev };
      (Object.keys(next) as CaptureSource[]).forEach((source) => {
        if (next[source].status === 'paused') {
          next[source] = { status: muted[source] ? 'muted' : 'connected', detail: next[source].detail };
        }
      });
      return next;
    });
    pushNotice('Recording resumed.', 'info');
  };

  /* -------------------------------- setup -------------------------------- */

  const ended = meeting && !['scheduled', 'recording'].includes(meeting.status);

  if (phase === 'setup') {
    return (
      <div className="space-y-6">
        <PageHeader
          eyebrow={
            <span className="flex items-center gap-2">
              <Link to="/dashboard" className="inline-flex items-center gap-1 hover:text-foreground">
                <ArrowLeft className="h-3 w-3" /> Dashboard
              </Link>
              <span className="text-muted-foreground/40">/</span>
              <span>Live recorder</span>
            </span>
          }
          title={meeting ? meeting.title : 'Start a live recording'}
          description={
            meeting
              ? `Created ${relativeTime(meeting.createdAt)} · ${meeting.status === 'recording' ? 'This meeting is already recording. Join to capture this device.' : 'Configure your audio, then start the meeting.'}`
              : 'Pick your microphone, optionally share system audio, and record a real conversation. Nothing is transcribed until audio starts.'
          }
          actions={
            meeting ? (
              <>
                <StatusBadge status={meeting.status} />
                <Button variant="outline" asChild>
                  <Link to={`/meetings/${meeting._id}`}>Meeting details</Link>
                </Button>
              </>
            ) : (
              <Button variant="outline" asChild>
                <Link to="/library">Choose existing</Link>
              </Button>
            )
          }
        />

        {existing.isLoading && meetingIdParam && (
          <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
            <Skeleton className="h-96 rounded-2xl" />
            <Skeleton className="h-96 rounded-2xl" />
          </div>
        )}

        {ended && (
          <FeatureNotice
            tone="warning"
            title="This meeting has ended"
            description="Transcripts and AI outputs are still available on the meeting page. Create a new meeting to record again."
            action={
              <Button size="sm" asChild>
                <Link to={`/meetings/${meeting!._id}`}>Open meeting</Link>
              </Button>
            }
          />
        )}

        {!ended && (
          <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
            <div className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle>Session setup</CardTitle>
                  <p className="text-xs text-muted-foreground">
                    Audio is captured in the browser and streamed over your authenticated socket connection.
                  </p>
                </CardHeader>
                <CardContent className="space-y-5">
                  {error && (
                    <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                      {error}
                    </div>
                  )}

                  {(!captureSupport.microphone || !captureSupport.systemAudio || !captureSupport.secureContext) && (
                    <FeatureNotice
                      tone="warning"
                      icon={<AlertTriangle className="h-4 w-4" />}
                      title="Browser capture support"
                      description={
                        <span className="space-y-1">
                          {!captureSupport.secureContext && (
                            <span className="block">
                              Audio capture requires a secure context (https:// or localhost).
                            </span>
                          )}
                          {!captureSupport.microphone && (
                            <span className="block">
                              Microphone capture is not available in this browser. Use desktop Chrome or Brave.
                            </span>
                          )}
                          {!captureSupport.systemAudio && (
                            <span className="block">
                              Tab audio sharing is not available in this browser. Use desktop Chrome or Brave to
                              share a Google Meet tab with “Share tab audio”.
                            </span>
                          )}
                        </span>
                      }
                    />
                  )}

                  {!meeting && (
                    <Field label="Meeting title" htmlFor="live-title" hint="You can rename it later; AI can also suggest a title.">
                      <Input
                        id="live-title"
                        value={title}
                        onChange={(event) => setTitle(event.target.value)}
                        placeholder="Weekly product sync"
                        maxLength={160}
                      />
                    </Field>
                  )}

                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-border/70 p-3">
                      <div className="flex items-center gap-3">
                        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                          <Mic className="h-4 w-4" />
                        </span>
                        <div>
                          <p className="text-xs font-medium">Microphone</p>
                          <p className="text-[11px] text-muted-foreground">Your voice, captured from this device.</p>
                        </div>
                      </div>
                      <Switch checked={micEnabled} onCheckedChange={setMicEnabled} label="Microphone" />
                    </div>

                    {micEnabled && (
                      <div className="space-y-2 pl-1">
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <select
                            value={micId}
                            onChange={(event) => setMicId(event.target.value)}
                            className="h-9 flex-1 rounded-lg border border-input bg-surface/60 px-3 text-xs outline-none focus:border-primary/60"
                          >
                            <option value="">Default microphone</option>
                            {devices.map((device, index) => (
                              <option key={device.deviceId || index} value={device.deviceId}>
                                {device.label || `Microphone ${index + 1}`}
                              </option>
                            ))}
                          </select>
                          <Button type="button" variant="outline" size="sm" onClick={testMicrophone}>
                            <Waves className="h-3.5 w-3.5" /> Test mic
                          </Button>
                        </div>
                        <div className="flex items-center gap-2 rounded-lg border border-border/60 bg-surface/40 px-3 py-2">
                          <Volume2 className="h-3.5 w-3.5 text-muted-foreground" />
                          <LevelMeter value={testStream ? micLevel : 0} />
                          <span className="ml-auto text-[10px] text-muted-foreground">
                            {testStream ? 'Listening — speak to test' : 'Not tested'}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-3 rounded-xl border border-border/70 p-3">
                    <div className="flex items-center gap-3">
                      <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent/10 text-accent">
                        <MonitorUp className="h-4 w-4" />
                      </span>
                      <div>
                        <p className="text-xs font-medium">Meeting audio (browser tab)</p>
                        <p className="text-[11px] text-muted-foreground">
                          Capture other participants from a Google Meet tab. Requires desktop Chrome or Brave with
                          “Share tab audio” enabled — system-wide audio is not captured.
                        </p>
                      </div>
                    </div>
                    <Tooltip
                      content={
                        !serverStt
                          ? 'Server transcription is not configured'
                          : !captureSupport.systemAudio
                            ? 'This browser does not support tab audio capture'
                            : 'Choose the Google Meet tab and enable “Share tab audio”'
                      }
                    >
                      <span>
                        <Switch
                          checked={systemEnabled}
                          onCheckedChange={setSystemEnabled}
                          disabled={!serverStt || !captureSupport.systemAudio}
                          label="Meeting audio"
                        />
                      </span>
                    </Tooltip>
                  </div>

                  {systemEnabled && (
                    <div className="rounded-lg border border-border/60 bg-surface/40 px-3 py-2 text-[11px] leading-5 text-muted-foreground">
                      <p>{captureSupport.systemAudioHint}</p>
                      <p className="mt-1">
                        When using a microphone and tab audio together, wear headphones so your microphone does not
                        re-capture other participants and create duplicate lines. Google Meet tab audio contains the
                        other participants, not your own microphone.
                      </p>
                    </div>
                  )}

                  <div className="rounded-xl border border-border/70 p-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-xs font-medium">
                        <Radio className="h-3.5 w-3.5 text-primary" /> Server transcription
                      </div>
                      <Badge variant={serverStt ? 'success' : 'warning'}>
                        {serverStt ? 'Configured' : 'Not configured'}
                      </Badge>
                    </div>
                    <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
                      {serverStt
                        ? `${speech?.label || 'Server transcription'} handles the microphone and meeting audio. Final segments are saved with timestamps.`
                        : speech?.limitation || STT_UNAVAILABLE}
                    </p>
                  </div>

                  {!serverStt && (
                    <FeatureNotice
                      tone="destructive"
                      icon={<AlertTriangle className="h-4 w-4" />}
                      title="Server transcription is not configured"
                      description={speech?.limitation || STT_UNAVAILABLE}
                    />
                  )}

                  <div className="flex flex-col gap-2 border-t border-border/60 pt-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="text-[11px] text-muted-foreground">
                      {serverStt ? `Server transcription: ${speech?.label || 'ready'}` : 'Server transcription required.'}
                    </div>
                    <Button
                      size="lg"
                      onClick={beginRecording}
                      loading={starting}
                      disabled={
                        !serverStt ||
                        (!(micEnabled && captureSupport.microphone) &&
                          !(systemEnabled && captureSupport.systemAudio))
                      }
                    >
                      {!starting && <Mic className="h-4 w-4" />}
                      {meeting?.status === 'recording' ? 'Join recording' : 'Start recording'}
                    </Button>
                  </div>
                </CardContent>
              </Card>

              <FeatureNotice
                tone="info"
                icon={<Info className="h-4 w-4" />}
                title="Recording consent and accuracy"
                description="Only record conversations you are permitted to record. Audio is sent to the configured server transcription provider and stored in your meeting database. Automatic transcription can make mistakes; edit final segments on the meeting page."
              />
            </div>

            <div className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle>Feature status</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  <div className="flex items-center justify-between rounded-lg border border-border/60 px-3 py-2 text-xs">
                    <span className="flex items-center gap-1.5">
                      <AudioLines className="h-3.5 w-3.5" /> Streaming STT
                    </span>
                    <Badge variant={serverStt ? 'success' : 'warning'}>
                      {serverStt ? speech?.label || 'Configured' : 'Not configured'}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between rounded-lg border border-border/60 px-3 py-2 text-xs">
                    <span className="flex items-center gap-1.5">
                      <Headphones className="h-3.5 w-3.5" /> Diarization
                    </span>
                    <Badge variant="outline">Not enabled</Badge>
                  </div>
                  <div className="flex items-center justify-between rounded-lg border border-border/60 px-3 py-2 text-xs">
                    <span className="flex items-center gap-1.5">
                      <Wand2 className="h-3.5 w-3.5" /> AI analysis
                    </span>
                    <Badge variant={llmConfigured ? 'success' : 'warning'}>
                      {llmConfigured ? 'LLM configured' : 'Heuristic fallback'}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between rounded-lg border border-border/60 px-3 py-2 text-xs">
                    <span className="flex items-center gap-1.5">
                      <Settings2 className="h-3.5 w-3.5" /> Secure context
                    </span>
                    <Badge variant={window.isSecureContext ? 'success' : 'warning'}>
                      {window.isSecureContext ? 'Yes' : 'Localhost only'}
                    </Badge>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>What gets saved</CardTitle>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-2 text-xs leading-5 text-muted-foreground">
                    <li className="flex gap-2"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" /> Final transcript segments with timestamps, confidence and source.</li>
                    <li className="flex gap-2"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" /> Speakers, renamed later by you.</li>
                    <li className="flex gap-2"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" /> A mixed audio recording uploaded when the meeting stops (if the browser supports MediaRecorder).</li>
                    <li className="flex gap-2"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" /> Summary and tasks queued after you stop, based only on saved transcript text.</li>
                  </ul>
                </CardContent>
              </Card>
            </div>
          </div>
        )}
      </div>
    );
  }

  /* --------------------------------- live -------------------------------- */

  const totalWords = segments.reduce((acc, segment) => acc + segment.text.split(/\s+/).filter(Boolean).length, 0);
  const allSpeakers = [...new Set(segments.map((segment) => segment.speakerId))];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-2xl border border-destructive/25 bg-destructive/[0.05] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-destructive/15 text-destructive">
            <LiveDot />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-display text-sm font-semibold">{meeting?.title}</p>
              {paused ? (
                <Badge variant="warning" className="gap-1"><Pause className="h-3 w-3" /> Paused</Badge>
              ) : (
                <Badge variant="destructive" className="gap-1"><LiveDot /> Recording</Badge>
              )}
              <Badge variant={joined ? 'success' : 'outline'}>
                {joined ? 'Room connected' : connectionState === 'connecting' ? 'Connecting' : 'Room offline'}
              </Badge>
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Server streaming transcription · {speech?.label || 'configured provider'} · {sources.length} source
              {sources.length === 1 ? '' : 's'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right">
            <p className="font-mono text-2xl font-semibold tabular-nums">{formatClock(elapsed)}</p>
            <p className="text-[10px] text-muted-foreground">{paused ? 'paused' : 'elapsed'}</p>
          </div>
          <Button
            variant="outline"
            size="lg"
            onClick={togglePause}
            disabled={phase === 'stopping'}
            aria-label={paused ? 'Resume recording' : 'Pause recording'}
          >
            {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
            {paused ? 'Resume' : 'Pause'}
          </Button>
          <Button
            variant="destructive"
            size="lg"
            onClick={stopRecording}
            loading={phase === 'stopping'}
            disabled={phase === 'stopping'}
          >
            {phase !== 'stopping' && <CircleStop className="h-4 w-4" />}
            {phase === 'stopping' ? 'Finishing…' : 'Stop & analyse'}
          </Button>
        </div>
      </div>

      {paused && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-warning/30 bg-warning/[0.06] px-4 py-2.5">
          <p className="flex items-center gap-2 text-xs text-warning">
            <Pause className="h-3.5 w-3.5" /> Recording is paused — no audio is captured or transcribed.
          </p>
          <Button size="sm" variant="outline" onClick={togglePause}>
            <Play className="h-3.5 w-3.5" /> Resume
          </Button>
        </div>
      )}

      {notices.length > 0 && (
        <div className="space-y-2">
          {notices.slice(-2).map((notice) => (
            <FeatureNotice
              key={notice.id}
              tone={notice.level === 'error' ? 'destructive' : notice.level === 'warning' ? 'warning' : 'info'}
              title={notice.level === 'error' ? 'Transcription error' : 'Live notice'}
              description={notice.text}
              icon={<AlertTriangle className="h-4 w-4" />}
            />
          ))}
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
        <Card className="flex h-[calc(100dvh-19rem)] min-h-[420px] flex-col">
          <CardHeader className="flex-row items-center justify-between space-y-0 border-b border-border/60 pb-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <AudioLines className="h-4 w-4 text-primary" /> Live transcript
              </CardTitle>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                Final segments are persisted immediately. Partial lines are provisional.
              </p>
            </div>
            <Badge variant="outline">{segments.length} saved</Badge>
          </CardHeader>
          <CardContent className="flex-1 overflow-y-auto p-4">
            {segments.length === 0 && !partials.mic && !partials.system ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
                <span className="relative flex h-14 w-14 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <span className="absolute inset-0 animate-pulse-ring rounded-full border border-primary/40" />
                  <Mic className="h-6 w-6" />
                </span>
                <div>
                  <p className="text-sm font-medium">{paused ? 'Recording paused' : 'Listening for speech…'}</p>
                  <p className="mt-1 max-w-xs text-xs leading-5 text-muted-foreground">
                    {paused
                      ? 'Resume to continue capturing audio and finalising new segments.'
                      : 'Speak or share system audio. Final segments appear here as the server transcription provider returns them.'}
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {segments.map((segment) => (
                  <div key={segment._id} className="flex gap-2.5">
                    <span
                      className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: segment.speakerColor || '#8B5CF6' }}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-semibold" style={{ color: segment.speakerColor || '#A78BFA' }}>
                          {speakerNames[segment.speakerId] || segment.speakerName || titleCase(segment.speakerId.replace(/-/g, ' '))}
                        </span>
                        <span className="font-mono text-[10px] text-muted-foreground">{formatClock(segment.startTime)}</span>
                        <SourceBadge source={segment.source} />
                      </div>
                      <p className="mt-0.5 text-sm leading-6 text-foreground/90">{segment.text}</p>
                    </div>
                  </div>
                ))}
                {(['mic', 'system'] as CaptureSource[]).map((source) =>
                  partials[source] ? (
                    <div key={source} className="flex gap-2.5 opacity-70">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-primary" />
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] font-semibold text-primary">Recognising…</span>
                          <SourceBadge source={source} />
                        </div>
                        <p className="mt-0.5 text-sm italic leading-6 text-muted-foreground">{partials[source]}</p>
                      </div>
                    </div>
                  ) : null,
                )}
                <div ref={transcriptEndRef} />
              </div>
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle>Audio sources</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {sources.includes('mic') && (
                <div
                  className={cn(
                    'rounded-xl border p-3',
                    sourceStates.mic.status === 'error' || sourceStates.mic.status === 'disconnected'
                      ? 'border-destructive/30 bg-destructive/[0.04]'
                      : muted.mic || paused
                        ? 'border-border bg-muted/20'
                        : 'border-primary/25 bg-primary/[0.04]',
                  )}
                >
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-xs font-medium">
                      {muted.mic ? <MicOff className="h-3.5 w-3.5 text-muted-foreground" /> : <Mic className="h-3.5 w-3.5 text-primary" />}
                      Microphone
                    </span>
                    <Button
                      size="sm"
                      variant={muted.mic ? 'destructive' : 'outline'}
                      onClick={() => toggleMute('mic')}
                      disabled={paused || sourceStates.mic.status === 'error' || sourceStates.mic.status === 'disconnected'}
                    >
                      {muted.mic ? 'Unmute' : 'Mute'}
                    </Button>
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <LevelMeter value={muted.mic || paused ? 0 : levels.mic} />
                  </div>
                  <SourceStatusLine state={sourceStates.mic} />
                </div>
              )}

              {sources.includes('system') && (
                <div
                  className={cn(
                    'rounded-xl border p-3',
                    sourceStates.system.status === 'error' || sourceStates.system.status === 'disconnected'
                      ? 'border-destructive/30 bg-destructive/[0.04]'
                      : muted.system || paused
                        ? 'border-border bg-muted/20'
                        : 'border-accent/25 bg-accent/[0.04]',
                  )}
                >
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-xs font-medium">
                      <MonitorUp className="h-3.5 w-3.5 text-accent" /> Meeting audio
                    </span>
                    <Button
                      size="sm"
                      variant={muted.system ? 'destructive' : 'outline'}
                      onClick={() => toggleMute('system')}
                      disabled={paused || sourceStates.system.status === 'error' || sourceStates.system.status === 'disconnected'}
                    >
                      {muted.system ? 'Unmute' : 'Mute'}
                    </Button>
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <LevelMeter value={muted.system || paused ? 0 : levels.system} tone="accent" />
                  </div>
                  <SourceStatusLine state={sourceStates.system} />
                </div>
              )}

              {sources.includes('system') &&
                (sourceStates.system.status === 'disconnected' || sourceStates.system.status === 'error') && (
                  <p className="text-[10px] leading-4 text-muted-foreground">
                    Meeting audio is no longer being captured. Stop and start a new recording, or re-share the Google
                    Meet tab with “Share tab audio” enabled.
                    {sources.includes('mic') ? ' The microphone keeps recording.' : ''}
                  </p>
                )}

              <div className="grid grid-cols-3 gap-2 pt-1">
                <div className="rounded-lg border border-border/60 p-2 text-center">
                  <p className="font-display text-base font-semibold">{segments.length}</p>
                  <p className="text-[9px] uppercase tracking-wider text-muted-foreground">Segments</p>
                </div>
                <div className="rounded-lg border border-border/60 p-2 text-center">
                  <p className="font-display text-base font-semibold">{totalWords}</p>
                  <p className="text-[9px] uppercase tracking-wider text-muted-foreground">Words</p>
                </div>
                <div className="rounded-lg border border-border/60 p-2 text-center">
                  <p className="font-display text-base font-semibold">{allSpeakers.length}</p>
                  <p className="text-[9px] uppercase tracking-wider text-muted-foreground">Speakers</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2">
                <Users className="h-4 w-4 text-muted-foreground" /> In the room
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap gap-2">
                <div className="flex items-center gap-2 rounded-full border border-border/70 py-1 pl-1 pr-2.5">
                  <Avatar name={user?.name} src={user?.avatar} size="xs" />
                  <span className="text-[11px]">You</span>
                </div>
                {presence
                  .filter((member) => member.id !== user?.id)
                  .map((member) => (
                    <div key={member.id} className="flex items-center gap-2 rounded-full border border-border/70 py-1 pl-1 pr-2.5">
                      <Avatar name={member.name} size="xs" />
                      <span className="text-[11px]">{member.name}</span>
                      <Badge variant="outline" className="px-1 py-0 text-[9px]">{member.role}</Badge>
                    </div>
                  ))}
                {presence.filter((member) => member.id !== user?.id).length === 0 && (
                  <p className="text-[11px] text-muted-foreground">Only you are connected right now.</p>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2">
                <Wand2 className="h-4 w-4 text-primary" /> After you stop
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-[11px] leading-5 text-muted-foreground">
              <p className="flex gap-2"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" /> The meeting is marked completed and duration saved.</p>
              <p className="flex gap-2"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" /> A summary is queued only if final segments exist.</p>
              <p className="flex gap-2"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" /> Action items are extracted from the saved transcript.</p>
              {!llmConfigured && (
                <p className="flex gap-2 text-warning"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Analysis will be labelled heuristic until an LLM key is configured.</p>
              )}
            </CardContent>
          </Card>

          {recordingSaved && (
            <p className="flex items-center gap-1.5 text-[11px] text-success">
              <CheckCircle2 className="h-3.5 w-3.5" /> Audio recording saved.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
