export interface STTSegment {
  text: string;
  speakerId: string;
  startTime: number;
  endTime: number;
  confidence: number | null;
}

export interface STTHandlers {
  onPartial: (segment: STTSegment) => void;
  onFinal: (segment: STTSegment) => void;
  onError: (error: Error) => void;
  onRecovered?: () => void;
  onClosed?: () => void;
}

export interface StreamingSTTSession {
  provider: string;
  supportsDiarization: boolean;
  sendAudio: (buffer: Buffer) => void;
  finish: () => Promise<void>;
  close: () => void;
}

export interface StreamingSTTProvider {
  id: string;
  supportsDiarization: boolean;
  isConfigured: boolean;
  createSession: (
    options: { source: string; language?: string; sampleRate?: number },
    handlers: STTHandlers,
  ) => StreamingSTTSession;
}

export class STTConfigurationError extends Error {
  code = 'STT_NOT_CONFIGURED';
}
