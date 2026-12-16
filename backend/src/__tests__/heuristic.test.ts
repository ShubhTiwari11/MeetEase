import { describe, expect, it } from 'vitest';
import { summarizeHeuristic, extractTasksHeuristic } from '../services/ai/heuristic';
import type { AnalysisSegment } from '../services/ai/types';

function segment(
  speaker: string,
  text: string,
  startTime = 0,
  endTime = startTime + 4,
): AnalysisSegment {
  return { speaker, text, startTime, endTime };
}

function sentenceCount(value: string): number {
  return value
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean).length;
}

describe('heuristic summary quality', () => {
  const shortMeeting: AnalysisSegment[] = [
    segment('Ravi', 'Um, so we decided to launch the pricing update on Friday.', 0),
    segment('Elena', 'Ravi will prepare the rollout checklist by Monday.', 5),
    segment('Ravi', 'Elena needs to review the migration plan before Thursday.', 10),
    segment('Elena', 'Yeah, I think that is right.', 15),
    segment('Ravi', 'There is a risk the database migration could fail during the launch window.', 20),
  ];

  it('condenses a short meeting instead of dumping the transcript', () => {
    const summary = summarizeHeuristic(shortMeeting);
    const executive = summary.executiveSummary;

    expect(executive.length).toBeGreaterThan(20);
    // Short meetings are summarised in at most two sentences.
    expect(sentenceCount(executive)).toBeLessThanOrEqual(2);
    // Filler is stripped from the generated prose.
    expect(executive).not.toMatch(/\b(um|uh|you know|kind of|sort of)\b/i);
    // The summary must be shorter than the transcript it came from.
    const transcriptLength = shortMeeting.reduce((total, s) => total + s.text.length, 0);
    expect(executive.length).toBeLessThan(transcriptLength * 0.7);
  });

  it('keeps key points distinct from the executive summary and decisions', () => {
    const summary = summarizeHeuristic(shortMeeting);
    const executive = summary.executiveSummary.toLowerCase();

    for (const point of summary.keyTakeaways) {
      expect(executive).not.toContain(point.toLowerCase());
      for (const decision of summary.decisions) {
        expect(decision.text.toLowerCase()).not.toBe(point.toLowerCase());
      }
    }
  });

  it('mirrors observed diarization labels without inventing identities', () => {
    const summary = summarizeHeuristic([
      segment('Speaker 1', 'We decided to keep the current onboarding flow.', 0),
      segment('Speaker 2', 'The analytics dashboard is still broken for new accounts.', 5),
      segment('Unknown speaker', 'Some audio could not be attributed to a speaker.', 10),
    ]);

    // Labels seen in the transcript are reported exactly; unattributed audio is
    // never turned into a made-up person or a fake "Unknown speaker" attendee.
    expect(summary.speakers).toEqual(['Speaker 1', 'Speaker 2']);
  });

  it('produces an executive paragraph with bounded length for a long meeting', () => {
    const longMeeting: AnalysisSegment[] = Array.from({ length: 34 }, (_, index) =>
      segment(
        index % 2 === 0 ? 'Priya' : 'Daniel',
        [
          'We reviewed the quarterly roadmap and agreed the billing migration is the top priority.',
          'Daniel will draft the rollback plan by Wednesday so the team can review the risk.',
          'The current checkout flow is slow and customers have reported failed payments.',
          'We could consider moving the analytics work to next month if capacity is tight.',
        ][index % 4],
        index * 8,
        index * 8 + 6,
      ),
    );

    const summary = summarizeHeuristic(longMeeting);
    const executive = summary.executiveSummary;

    expect(sentenceCount(executive)).toBeLessThanOrEqual(4);
    const words = executive.split(/\s+/).filter(Boolean).length;
    expect(words).toBeLessThanOrEqual(125);
    expect(executive).not.toMatch(/\b(um|uh)\b/i);
  });
});

describe('heuristic action-item extraction', () => {
  it('extracts a direct assignment with its owner and deadline evidence', () => {
    const tasks = extractTasksHeuristic([
      segment('Priya', 'Ravi, can you prepare the rollout checklist by Monday?', 12),
    ]);

    expect(tasks.length).toBeGreaterThan(0);
    const task = tasks.find((item) => item.assigneeName === 'Ravi');
    expect(task).toBeTruthy();
    expect(task?.deadlineText).toMatch(/monday/i);
    expect(task?.suggested).toBe(false);
    expect(task?.sourceTimestamp).toBe(12);
  });

  it('attributes a self-commitment to the named speaker', () => {
    const tasks = extractTasksHeuristic([
      segment('Elena', 'I will send the revised contract to legal tomorrow.', 30),
    ]);

    expect(tasks.length).toBe(1);
    expect(tasks[0].assigneeName).toBe('Elena');
    expect(tasks[0].title.toLowerCase()).toContain('send the revised contract');
  });

  it('marks suggestions as unconfirmed and never turns diarization labels into owners', () => {
    const tasks = extractTasksHeuristic([
      segment('Speaker 2', 'We could maybe migrate the billing tables next month.', 0),
      segment('Speaker 3', "I'll fix the login redirect bug today.", 8),
    ]);

    const suggestion = tasks.find((task) => /migrate the billing/i.test(task.title));
    expect(suggestion?.suggested).toBe(true);
    expect(suggestion?.assigneeName).toBeUndefined();

    for (const task of tasks) {
      expect(task.assigneeName || '').not.toMatch(/^speaker\s*\d+/i);
      expect(task.assigneeName || '').not.toMatch(/^(unknown speaker|microphone|system audio)$/i);
    }
  });

  it('deduplicates repeated commitments', () => {
    const tasks = extractTasksHeuristic([
      segment('Priya', 'I will update the pricing page before Friday.', 0),
      segment('Priya', 'I will update the pricing page before Friday.', 20),
    ]);

    expect(tasks).toHaveLength(1);
  });

  it('captures every named person and their own deadline in one speaker turn', () => {
    const tasks = extractTasksHeuristic([
      segment(
        'Ravi',
        'Ravi will send the pricing deck by Friday, Priya will review the migration plan before Thursday, Arjun will book the venue by next Monday and Meera will draft the release notes tomorrow.',
        0,
        12,
      ),
    ]);

    const byOwner = new Map(tasks.map((task) => [task.assigneeName, task]));
    expect(byOwner.size).toBe(4);
    expect(byOwner.get('Ravi')?.deadlineText).toMatch(/friday/i);
    expect(byOwner.get('Priya')?.deadlineText).toMatch(/thursday/i);
    expect(byOwner.get('Arjun')?.deadlineText).toMatch(/monday/i);
    expect(byOwner.get('Meera')?.deadlineText).toMatch(/tomorrow/i);
    expect(byOwner.get('Ravi')?.title.toLowerCase()).toContain('send the pricing deck');
    expect(byOwner.get('Priya')?.title.toLowerCase()).toContain('review the migration plan');
  });

  it('does not split a task that merely mentions the next meeting agenda', () => {
    const tasks = extractTasksHeuristic([
      segment('Rahul', 'Rahul will prepare the next meeting agenda by Friday.', 0, 4),
    ]);

    expect(tasks).toEqual([
      expect.objectContaining({
        assigneeName: 'Rahul',
        deadlineText: 'Friday',
        title: expect.stringMatching(/prepare the next meeting agenda/i),
      }),
    ]);
  });
});
