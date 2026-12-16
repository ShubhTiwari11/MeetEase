import { describe, expect, it, vi } from 'vitest';
import {
  describeCaptureError,
  getCaptureSupport,
  hasLiveAudioTrack,
  stopMediaStream,
} from './audio';

function track(readyState: 'live' | 'ended' = 'live') {
  return { readyState, stop: vi.fn(), kind: 'audio' } as unknown as MediaStreamTrack;
}

function streamWith(audio: MediaStreamTrack[], video: MediaStreamTrack[] = []) {
  return {
    getAudioTracks: () => audio,
    getVideoTracks: () => video,
    getTracks: () => [...audio, ...video],
  } as unknown as MediaStream;
}

describe('audio capture helpers', () => {
  it('only reports a live audio track as capturable', () => {
    expect(hasLiveAudioTrack(null)).toBe(false);
    expect(hasLiveAudioTrack(streamWith([]))).toBe(false);
    expect(hasLiveAudioTrack(streamWith([], [track()]))).toBe(false);
    expect(hasLiveAudioTrack(streamWith([track('ended')]))).toBe(false);
    expect(hasLiveAudioTrack(streamWith([track('live')], [track('live')]))).toBe(true);
  });

  it('stops every audio and video track so devices and tab shares are released', () => {
    const audio = track();
    const video = track();
    stopMediaStream(streamWith([audio], [video]));
    expect(audio.stop).toHaveBeenCalledTimes(1);
    expect(video.stop).toHaveBeenCalledTimes(1);
  });

  it('does not throw when a track is already ended', () => {
    const audio = track();
    (audio.stop as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error('already ended');
    });
    expect(() => stopMediaStream(streamWith([audio]))).not.toThrow();
  });

  it('maps denied, missing and busy device errors to actionable messages', () => {
    expect(describeCaptureError({ name: 'NotAllowedError' }, 'microphone')).toMatch(
      /permission was denied/i,
    );
    expect(describeCaptureError({ name: 'NotAllowedError' }, 'system')).toMatch(
      /Share tab audio/i,
    );
    expect(describeCaptureError({ name: 'NotFoundError' }, 'microphone')).toMatch(
      /No microphone was found/i,
    );
    expect(describeCaptureError({ name: 'NotReadableError' }, 'microphone')).toMatch(/busy|unavailable/i);
    expect(describeCaptureError({ name: 'NotFoundError' }, 'system')).toMatch(/Google Meet tab/i);
    // Raw messages that are not permission errors stay specific.
    expect(describeCaptureError(new Error('No live audio track was shared.'), 'system')).toBe(
      'No live audio track was shared.',
    );
    expect(describeCaptureError({ name: 'SomethingElse' }, 'microphone')).toMatch(/could not be started/i);
  });

  it('identifies desktop Chrome/Brave and explains tab audio without overclaiming system capture', () => {
    const originalUserAgent = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
    const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn(), getDisplayMedia: vi.fn() },
    });
    try {
      const support = getCaptureSupport();
      expect(support.browserName).toBe('chrome');
      expect(support.chromiumDesktop).toBe(true);
      expect(support.microphone).toBe(true);
      expect(support.systemAudio).toBe(true);
      expect(support.systemAudioHint).toMatch(/Google Meet tab/i);
      expect(support.systemAudioHint).toMatch(/Share tab audio/i);
      expect(support.systemAudioHint).toMatch(/not captured/i);
    } finally {
      if (originalUserAgent) Object.defineProperty(navigator, 'userAgent', originalUserAgent);
      else delete (navigator as unknown as Record<string, unknown>).userAgent;
      if (originalMediaDevices) Object.defineProperty(navigator, 'mediaDevices', originalMediaDevices);
      else delete (navigator as unknown as Record<string, unknown>).mediaDevices;
    }
  });
});
