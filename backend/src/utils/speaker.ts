/**
 * Resolves a stable, human-readable label for a speaker id when no Speaker
 * document exists yet. Capture sources are labelled by where the audio came
 * from; diarization ids keep their number. It must never return the generic
 * "Unknown speaker" placeholder that used to leak into the UI.
 */
export function fallbackSpeakerName(speakerId?: string | null): string {
  const id = (speakerId || '').trim();
  if (!id) return 'Speaker';

  const lower = id.toLowerCase();
  if (lower === 'mic' || lower.startsWith('mic-') || lower.endsWith(':mic') || lower.includes('microphone')) {
    return 'Microphone';
  }
  if (
    lower === 'system' ||
    lower.startsWith('system-') ||
    lower.endsWith(':system') ||
    lower.includes('system audio') ||
    lower.includes('meeting audio')
  ) {
    return 'Meeting audio';
  }
  if (lower.includes('browser-speech') || lower.includes('browser speech')) {
    return 'Microphone (browser)';
  }
  if (lower === 'upload' || lower.startsWith('upload') || lower === 'file' || lower === 'import') {
    return 'Imported audio';
  }
  if (lower === 'mock' || lower.includes('demo')) return 'Demo audio';

  const numbered = lower.match(/(?:speaker|spk|channel)[\s_-]*(\d+)/);
  if (numbered) return `Speaker ${numbered[1]}`;

  return 'Speaker';
}

/** True when a speaker id is a real diarization/person label rather than a source. */
export function isPersonSpeakerId(speakerId?: string | null): boolean {
  const id = (speakerId || '').trim();
  if (!id) return false;
  return !/^(mic|system|upload|file|import|mock|browser-speech)(?:[-_:]|$)/i.test(id);
}
