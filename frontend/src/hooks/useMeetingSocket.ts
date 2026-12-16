import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getSocket, connectSocket, disconnectSocket } from '@/lib/socket';
import { useAuthStore } from '@/store/auth';
import type { Segment, Task, SummaryState } from '@/lib/types';

export interface Presence {
  id: string;
  name: string;
  role: 'owner' | 'editor' | 'viewer';
}

export interface MeetingEventHandlers {
  onPartial?: (payload: {
    meetingId: string;
    source: 'mic' | 'system';
    speakerId: string;
    text: string;
    startTime: number;
    endTime: number;
    confidence?: number;
  }) => void;
  onFinal?: (payload: {
    meetingId: string;
    segment: Segment;
    source: string;
    provider: string;
    diarization: boolean;
  }) => void;
  onTranscriptError?: (payload: { meetingId: string; source: string; message: string }) => void;
  onTranscriptNotice?: (payload: { meetingId: string; message: string; level: string }) => void;
  onTranscriptState?: (payload: { meetingId: string; source: string; state: string }) => void;
  onSummary?: (payload: {
    meetingId: string;
    status: SummaryState;
    provider?: string;
    error?: string;
  }) => void;
  onTask?: (payload: { task?: Task; taskId?: string }) => void;
  onMeetingUpdated?: (payload: { meetingId: string; status?: string }) => void;
  onPresence?: (presence: Presence[]) => void;
  onSpeaker?: (payload: { speakerId: string; displayName: string }) => void;
}

export function useSocketConnection() {
  const user = useAuthStore((state) => state.user);
  const [connected, setConnected] = React.useState(() => getSocket().connected);

  React.useEffect(() => {
    const socket = getSocket();
    const onConnect = () => setConnected(true);
    const onDisconnect = () => setConnected(false);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    if (user) connectSocket();
    else disconnectSocket();
    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
    };
  }, [user]);

  return connected;
}

/**
 * Joins the authenticated meeting room and wires realtime events into React.
 * Handlers are kept in a ref so callers can pass inline closures without
 * re-subscribing on every render.
 */
export function useMeetingRoom(
  meetingId: string | undefined,
  handlers: MeetingEventHandlers,
  options: { enabled?: boolean } = {},
) {
  const enabled = options.enabled !== false;
  const queryClient = useQueryClient();
  const handlersRef = React.useRef(handlers);
  handlersRef.current = handlers;

  const [presence, setPresence] = React.useState<Presence[]>([]);
  const [joined, setJoined] = React.useState(false);
  const [joinError, setJoinError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!meetingId || !enabled) return;
    const socket = getSocket();
    if (!socket.connected) connectSocket();

    const join = () => {
      socket.emit(
        'meeting:join',
        { meetingId },
        (ack: { ok: boolean; error?: string; presence?: Presence[] }) => {
          if (ack?.ok) {
            setJoined(true);
            setJoinError(null);
            if (ack.presence) setPresence(ack.presence);
          } else {
            setJoinError(ack?.error || 'Could not join the live room');
          }
        },
      );
    };

    const onConnect = () => join();
    socket.on('connect', onConnect);
    if (socket.connected) join();
    else connectSocket();

    const partial = (payload: any) => handlersRef.current.onPartial?.(payload);
    const final = (payload: any) => {
      handlersRef.current.onFinal?.(payload);
      queryClient.invalidateQueries({ queryKey: ['meeting', meetingId, 'transcript'] });
    };
    const transcriptError = (payload: any) => handlersRef.current.onTranscriptError?.(payload);
    const notice = (payload: any) => handlersRef.current.onTranscriptNotice?.(payload);
    const state = (payload: any) => handlersRef.current.onTranscriptState?.(payload);
    const summary = (payload: any) => {
      handlersRef.current.onSummary?.(payload);
      queryClient.invalidateQueries({ queryKey: ['meeting', meetingId] });
      queryClient.invalidateQueries({ queryKey: ['meeting', meetingId, 'summary'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    };
    const task = (payload: any) => {
      handlersRef.current.onTask?.(payload);
      queryClient.invalidateQueries({ queryKey: ['meeting', meetingId] });
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
    };
    const meetingUpdated = (payload: any) => {
      handlersRef.current.onMeetingUpdated?.(payload);
      queryClient.invalidateQueries({ queryKey: ['meeting', meetingId] });
      queryClient.invalidateQueries({ queryKey: ['meetings'] });
    };
    const presenceUpdate = (payload: any) => {
      if (payload?.presence) {
        setPresence(payload.presence);
        handlersRef.current.onPresence?.(payload.presence);
      }
    };
    const speaker = (payload: any) => {
      handlersRef.current.onSpeaker?.(payload);
      queryClient.invalidateQueries({ queryKey: ['meeting', meetingId, 'transcript'] });
    };
    const deleted = () => {
      queryClient.invalidateQueries({ queryKey: ['meetings'] });
    };

    socket.on('transcript:partial', partial);
    socket.on('transcript:final', final);
    socket.on('transcript:error', transcriptError);
    socket.on('transcript:notice', notice);
    socket.on('transcript:state', state);
    socket.on('meeting:summary-ready', summary);
    socket.on('meeting:summary-status', summary);
    socket.on('action-item:created', task);
    socket.on('action-item:updated', task);
    socket.on('action-item:deleted', task);
    socket.on('meeting:updated', meetingUpdated);
    socket.on('meeting:ended', meetingUpdated);
    socket.on('meeting:started', meetingUpdated);
    socket.on('participant:joined', presenceUpdate);
    socket.on('participant:left', presenceUpdate);
    socket.on('participants:presence', presenceUpdate);
    socket.on('speaker:detected', speaker);
    socket.on('speaker:updated', speaker);
    socket.on('meeting:deleted', deleted);

    return () => {
      socket.emit('meeting:leave', { meetingId });
      socket.off('connect', onConnect);
      socket.off('transcript:partial', partial);
      socket.off('transcript:final', final);
      socket.off('transcript:error', transcriptError);
      socket.off('transcript:notice', notice);
      socket.off('transcript:state', state);
      socket.off('meeting:summary-ready', summary);
      socket.off('meeting:summary-status', summary);
      socket.off('action-item:created', task);
      socket.off('action-item:updated', task);
      socket.off('action-item:deleted', task);
      socket.off('meeting:updated', meetingUpdated);
      socket.off('meeting:ended', meetingUpdated);
      socket.off('meeting:started', meetingUpdated);
      socket.off('participant:joined', presenceUpdate);
      socket.off('participant:left', presenceUpdate);
      socket.off('participants:presence', presenceUpdate);
      socket.off('speaker:detected', speaker);
      socket.off('speaker:updated', speaker);
      socket.off('meeting:deleted', deleted);
    };
  }, [meetingId, enabled, queryClient]);

  return { presence, joined, joinError };
}

/** Global notification stream used by the app shell. */
export function useNotificationStream(onNotification: () => void) {
  const handler = React.useRef(onNotification);
  handler.current = onNotification;
  React.useEffect(() => {
    const socket = getSocket();
    const listener = () => handler.current();
    socket.on('notification:new', listener);
    return () => {
      socket.off('notification:new', listener);
    };
  }, []);
}
