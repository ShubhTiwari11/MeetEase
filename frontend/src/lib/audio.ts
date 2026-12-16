/**
 * Real audio capture.
 *
 * Microphone audio comes from getUserMedia, system/tab audio from
 * getDisplayMedia (both real browser APIs — nothing is simulated). Samples are
 * downmixed, resampled to 16 kHz mono, converted to signed 16-bit PCM and
 * handed to the caller in chunks for streaming transcription.
 */

export interface PcmCaptureOptions {
  onChunk: (chunk: ArrayBuffer) => void;
  onLevel?: (level: number) => void;
  targetSampleRate?: number;
  muted?: boolean;
}

export interface PcmCapture {
  stop: () => void;
  setMuted: (muted: boolean) => void;
  /** Temporarily stops emitting audio while keeping the stream and context alive. */
  setPaused: (paused: boolean) => void;
  getLevel: () => number;
  sampleRate: number;
}

export type CaptureKind = 'microphone' | 'system';

export interface CaptureSupport {
  secureContext: boolean;
  microphone: boolean;
  systemAudio: boolean;
  /** Chromium desktop (Chrome, Brave, Edge, Opera) reliably offers tab audio. */
  chromiumDesktop: boolean;
  browserName: 'chrome' | 'brave' | 'edge' | 'firefox' | 'safari' | 'other';
  systemAudioHint: string;
}

function listenerCount(stream: MediaStream | null | undefined): number {
  return stream ? stream.getAudioTracks().filter((track) => track.readyState === 'live').length : 0;
}

/** True only when the stream contains at least one live audio track. */
export function hasLiveAudioTrack(stream: MediaStream | null | undefined): boolean {
  return listenerCount(stream) > 0;
}

/** Stops every track (audio and video) on a stream so the browser releases devices. */
export function stopMediaStream(stream: MediaStream | null | undefined): void {
  stream?.getTracks().forEach((track) => {
    try {
      track.stop();
    } catch {
      // Track may already have ended.
    }
  });
}

/**
 * Describes what browser APIs are available and gives honest browser-specific
 * guidance. No browser on macOS offers universal system-audio capture; the
 * reliable path is sharing a Chrome/Brave tab with "Share tab audio" enabled.
 */
export function getCaptureSupport(): CaptureSupport {
  const hasNavigator = typeof navigator !== 'undefined';
  const mediaDevices = hasNavigator ? navigator.mediaDevices : undefined;
  const ua = hasNavigator ? navigator.userAgent || '' : '';
  const brave = hasNavigator && Boolean((navigator as unknown as { brave?: unknown }).brave);
  const edge = /Edg\/|EdgA\/|EdgiOS\//.test(ua);
  const chrome = /Chrome\/|Chromium\/|CriOS\//.test(ua) && !edge;
  const firefox = /Firefox\/|FxiOS\//.test(ua);
  const safari = /Safari\//.test(ua) && !chrome && !edge && !/Chromium\//.test(ua);
  const browserName: CaptureSupport['browserName'] = brave
    ? 'brave'
    : edge
      ? 'edge'
      : chrome
        ? 'chrome'
        : firefox
          ? 'firefox'
          : safari
            ? 'safari'
            : 'other';
  const chromiumDesktop = (chrome || brave || edge) && !/Mobile|Android|iPhone|iPad/.test(ua);
  return {
    secureContext: typeof window === 'undefined' ? true : Boolean(window.isSecureContext),
    microphone: Boolean(mediaDevices?.getUserMedia),
    systemAudio: Boolean(mediaDevices?.getDisplayMedia),
    chromiumDesktop,
    browserName,
    systemAudioHint: chromiumDesktop
      ? 'In the share picker choose the Google Meet tab (Chrome tab) and turn on “Share tab audio”. System-wide audio is not captured.'
      : 'Tab audio is most reliable in desktop Chrome or Brave. Choose the Google Meet tab and enable “Share tab audio” if your browser offers it. Safari/Firefox support varies and system-wide audio is not available.',
  };
}

/** Converts browser media errors into actionable, non-technical messages. */
export function describeCaptureError(error: unknown, kind: CaptureKind): string {
  const fallback =
    kind === 'microphone'
      ? 'Microphone access could not be started. Check browser permissions and try again.'
      : 'Meeting audio could not be shared. Choose the Google Meet tab and enable “Share tab audio”.';
  const name = error && typeof error === 'object' && 'name' in error ? String((error as { name?: string }).name) : '';
  const rawMessage = error instanceof Error ? error.message : '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return kind === 'microphone'
        ? 'Microphone permission was denied. Allow microphone access in the browser’s site settings, then try again.'
        : 'Tab sharing was cancelled or blocked. In Chrome or Brave, choose the Google Meet tab and turn on “Share tab audio”.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return kind === 'microphone'
        ? 'No microphone was found. Connect a microphone and try again.'
        : 'No shareable tab or screen was found. Open the Google Meet tab in Chrome or Brave and share that tab with audio.';
    case 'NotReadableError':
    case 'TrackStartError':
      return kind === 'microphone'
        ? 'The microphone is busy or unavailable (another app may be using it). Close that app and try again.'
        : 'The browser could not capture tab audio. Restart the tab share and enable “Share tab audio”.';
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return kind === 'microphone'
        ? 'The selected microphone is no longer available. Choose another microphone and try again.'
        : fallback;
    case 'AbortError':
      return kind === 'system'
        ? 'Tab sharing was interrupted before audio started. Try sharing the Google Meet tab again.'
        : fallback;
    default:
      break;
  }
  if (rawMessage && !/Permission|denied|NotAllowed/i.test(rawMessage)) return rawMessage;
  return fallback;
}

function downsampleBuffer(
  input: Float32Array,
  sourceRate: number,
  targetRate: number,
  state: { carry: Float32Array; position: number },
): Float32Array {
  if (sourceRate === targetRate) return input;
  const ratio = sourceRate / targetRate;
  let buffer: Float32Array;
  if (state.carry.length) {
    buffer = new Float32Array(state.carry.length + input.length);
    buffer.set(state.carry, 0);
    buffer.set(input, state.carry.length);
  } else {
    buffer = input;
  }

  const out: number[] = [];
  let pos = state.position;
  while (pos + 1 < buffer.length) {
    const index = Math.floor(pos);
    const fraction = pos - index;
    out.push(buffer[index] * (1 - fraction) + buffer[index + 1] * fraction);
    pos += ratio;
  }
  const consumed = Math.floor(pos);
  state.carry = buffer.slice(Math.min(consumed, buffer.length));
  state.position = pos - consumed;
  return Float32Array.from(out);
}

export async function startPcmCapture(
  stream: MediaStream,
  options: PcmCaptureOptions,
): Promise<PcmCapture> {
  if (!hasLiveAudioTrack(stream)) {
    throw new Error('No live audio track is available to capture. Reconnect the microphone or re-share the tab with audio.');
  }
  const targetRate = options.targetSampleRate || 16000;
  const AudioContextCtor: typeof AudioContext =
    window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextCtor) throw new Error('This browser does not support the Web Audio API.');

  let context: AudioContext;
  try {
    context = new AudioContextCtor({ sampleRate: targetRate });
  } catch {
    context = new AudioContextCtor();
  }
  if (context.state === 'suspended') await context.resume();

  const source = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  analyser.smoothingTimeConstant = 0.6;

  // ScriptProcessorNode is used because it has the widest support for raw PCM
  // capture; the processing here is intentionally minimal.
  const processor = context.createScriptProcessor(4096, 1, 1);
  const muteGain = context.createGain();
  muteGain.gain.value = 0;

  source.connect(analyser);
  source.connect(processor);
  processor.connect(muteGain);
  // Gain is zero: this keeps the processor alive without playing captured
  // audio back through the speakers (no echo/feedback loop).
  muteGain.connect(context.destination);

  const timeData = new Float32Array(analyser.fftSize);
  const resampleState = { carry: new Float32Array(0), position: 0 };
  let muted = Boolean(options.muted);
  let paused = false;
  let stopped = false;
  let level = 0;

  processor.onaudioprocess = (event) => {
    if (stopped) return;
    const buffer = event.inputBuffer;
    const channels = Math.max(1, buffer.numberOfChannels);
    // Downmix to mono so stereo meeting audio is not half-dropped, then resample
    // to the provider's expected rate. Source streams stay separate upstream.
    let input: Float32Array;
    if (channels === 1) {
      input = buffer.getChannelData(0);
    } else {
      input = new Float32Array(buffer.length);
      for (let channel = 0; channel < channels; channel++) {
        const data = buffer.getChannelData(channel);
        for (let i = 0; i < data.length; i++) input[i] += data[i] / channels;
      }
    }

    analyser.getFloatTimeDomainData(timeData);
    let sum = 0;
    for (let i = 0; i < timeData.length; i++) sum += timeData[i] * timeData[i];
    level = Math.min(1, Math.sqrt(sum / timeData.length) * 4.2);
    options.onLevel?.(level);

    if (muted || paused) return;
    const resampled = downsampleBuffer(input, context.sampleRate, targetRate, resampleState);
    if (!resampled.length) return;
    const pcm = new Int16Array(resampled.length);
    for (let i = 0; i < resampled.length; i++) {
      const sample = Math.max(-1, Math.min(1, resampled[i]));
      pcm[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    }
    options.onChunk(pcm.buffer);
  };

  return {
    sampleRate: targetRate,
    getLevel: () => level,
    setMuted: (next) => {
      muted = next;
      if (next) level = 0;
    },
    setPaused: (next) => {
      paused = next;
      if (next) level = 0;
      else resampleState.carry = new Float32Array(0);
      resampleState.position = 0;
    },
    stop: () => {
      if (stopped) return;
      stopped = true;
      processor.onaudioprocess = null;
      try {
        source.disconnect();
        analyser.disconnect();
        processor.disconnect();
        muteGain.disconnect();
      } catch {
        // already disconnected
      }
      void context.close().catch(() => undefined);
    },
  };
}

export async function requestMicrophone(deviceId?: string): Promise<MediaStream> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error(
      'Microphone capture is not available in this browser or context. Use Chrome or Brave on https:// or localhost.',
    );
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
      video: false,
    });
    if (!hasLiveAudioTrack(stream)) {
      stopMediaStream(stream);
      throw new Error('The browser returned no live microphone track. Check that a microphone is connected and try again.');
    }
    return stream;
  } catch (error) {
    throw new Error(describeCaptureError(error, 'microphone'));
  }
}

export async function requestSystemAudio(): Promise<MediaStream> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
    throw new Error(
      'Tab audio capture is not supported in this browser. Use desktop Chrome or Brave and choose the Google Meet tab with “Share tab audio” enabled.',
    );
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      // Chromium requires a video track to offer tab/system audio. It is kept
      // alive (but never rendered) so the browser keeps the share session and
      // its "Stop sharing" control active; stopping it can end tab audio too.
      video: { frameRate: 1, width: { max: 320 }, height: { max: 180 } },
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 2,
      },
    });
  } catch (error) {
    throw new Error(describeCaptureError(error, 'system'));
  }
  if (!hasLiveAudioTrack(stream)) {
    // Never pretend meeting audio is being captured when the picker returned
    // only a video track (the "Share tab audio" checkbox was not enabled).
    stopMediaStream(stream);
    throw new Error(
      'No audio track was shared. Re-share the Google Meet tab in Chrome or Brave and turn on “Share tab audio”.',
    );
  }
  return stream;
}

export async function listMicrophones(): Promise<MediaDeviceInfo[]> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((d) => d.kind === 'audioinput');
}
