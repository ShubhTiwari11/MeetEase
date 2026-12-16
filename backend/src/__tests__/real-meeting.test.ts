import { describe, expect, it } from 'vitest';
import { extractTasksHeuristic, summarizeHeuristic } from '../services/ai/heuristic';
import { mergeAnalysisSegments } from '../services/transcript.service';
import { fallbackSpeakerName } from '../utils/speaker';
import type { AnalysisSegment } from '../services/ai/types';

/**
 * Regression fixture from a real recorded meeting (website launch planning).
 * The corrected transcript is what the 12s local-whisper pipeline now
 * produces; the misheard variant reproduces the old 5s-chunk errors
 * ("Neha" -> "The NEAR") so task extraction is never silently lossy.
 */
function segment(text: string, startTime: number, endTime: number, speaker = 'Microphone'): AnalysisSegment {
  return { text, speaker, startTime, endTime };
}

const corrected: AnalysisSegment[] = [
  segment('So, today we discuss the website launch.', 1.7, 6.8),
  segment('Rahul will complete the backend API integration by Friday.', 6.8, 11.9),
  segment('Priya will finish the front-end dashboard by next Wednesday.', 11.9, 17.1),
  segment(
    'Amit will prepare the marketing strategy by Thursday and Neha will test the application and submit a bug report by Saturday.',
    22.2,
    32.4,
  ),
  segment('We decided to launch the first working version by the end of this month.', 32.4, 37.5),
  segment(
    'Our total budget is 5 lakh, I will coordinate with everyone and review progress in our next meeting on Monday at 10am.',
    37.5,
    49.9,
  ),
];

describe('real meeting regression: name/deadline/assignment accuracy', () => {
  it('extracts every named assignment from the corrected transcript', () => {
    const tasks = extractTasksHeuristic(corrected);
    const summary = tasks.map((task) => ({
      title: task.title,
      assignee: task.assigneeName,
      deadline: task.deadlineText,
    }));

    expect(summary).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ assignee: 'Rahul', deadline: 'Friday' }),
        expect.objectContaining({ assignee: 'Priya', deadline: 'next Wednesday' }),
        expect.objectContaining({ assignee: 'Amit', deadline: 'Thursday' }),
        expect.objectContaining({ assignee: 'Neha', deadline: 'Saturday' }),
      ]),
    );

    const neha = tasks.find((task) => task.assigneeName === 'Neha');
    expect(neha?.title).toMatch(/test the application/i);
    expect(neha?.title).toMatch(/bug report/i);
    // Deadlines must not be duplicated into the task title.
    expect(neha?.title).not.toMatch(/by saturday/i);

    const amit = tasks.find((task) => task.assigneeName === 'Amit');
    expect(amit?.title).toMatch(/marketing strategy/i);
    expect(amit?.title).not.toMatch(/by thursday/i);
  });

  it('merges ASR fragments so deadlines are not detached from their assignment', () => {
    // Verbatim segment boundaries produced by the 12s local-whisper session
    // for this recording: the deadline "by Saturday" lands in its own segment.
    const asr: AnalysisSegment[] = [
      segment('So, Today we discuss the website launch, Rahul will complete the backend API integration', 0, 15.6),
      segment('by Friday, Priya will finish the front-end dashboard by next Wednesday, Amit will prepare', 15.6, 22.6),
      segment('the meeting strategy by Thursday and Neha will test the application and submit a bug report', 22.6, 29.8),
      segment('by Saturday.', 29.8, 31.5),
      segment('We decided to launch the first working version by the end of this month.', 31.5, 36.9),
      segment('Our local budget is 5 lakh, I will coordinate with everyone and review progress in our next', 36.9, 42.4),
      segment('meeting on Monday at 10am.', 42.4, 44.6),
    ];

    const merged = mergeAnalysisSegments(asr);
    expect(merged.length).toBeLessThan(asr.length);
    expect(merged.some((s) => /bug report by Saturday\.$/i.test(s.text))).toBe(true);
    expect(merged.some((s) => /10am\.$/i.test(s.text))).toBe(true);

    const tasks = extractTasksHeuristic(merged);
    expect(tasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ assigneeName: 'Rahul', deadlineText: 'Friday' }),
        expect.objectContaining({ assigneeName: 'Priya', deadlineText: 'next Wednesday' }),
        expect.objectContaining({ assigneeName: 'Amit', deadlineText: 'Thursday' }),
        expect.objectContaining({ assigneeName: 'Neha', deadlineText: 'Saturday' }),
      ]),
    );
  });

  it('repairs ASR mid-sentence full stops so a trailing deadline stays attached', () => {
    const merged = mergeAnalysisSegments([
      segment('Arjun will book the venue.', 7.2, 11.8),
      segment('by next Monday. Meera will draft the release notes tomorrow.', 12.0, 16.2),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].text).toMatch(/venue by next Monday/i);
    const tasks = extractTasksHeuristic(merged);
    expect(tasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ assigneeName: 'Arjun', deadlineText: 'next Monday' }),
        expect.objectContaining({ assigneeName: 'Meera' }),
      ]),
    );
  });

  it('removes duplicated boundary words when stitching ASR segments', () => {
    const merged = mergeAnalysisSegments([
      segment('Anjali will finalise the', 10.8, 12.0),
      segment('the launch checklist before the end of this week.', 12.0, 14.2),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].text).toMatch(/finalise the launch checklist/i);
    expect(merged[0].text).not.toMatch(/the the/i);
    const tasks = extractTasksHeuristic(merged);
    expect(tasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ assigneeName: 'Anjali', deadlineText: expect.stringMatching(/end of this week/i) }),
      ]),
    );
  });

  it('never treats a capture-source label as a person', () => {
    for (const speaker of ['Microphone', 'Microphone (browser)', 'Meeting audio', 'Imported audio', 'Speaker 2']) {
      const tasks = extractTasksHeuristic([
        segment('I will review the launch budget on Monday.', 1, 5, speaker),
      ]);
      expect(tasks.some((task) => task.assigneeName)).toBe(false);
    }
  });

  it('keeps the testing task even when the name is misheard, without inventing an owner', () => {
    const misheard: AnalysisSegment[] = [
      segment('Today we discuss the website launch.', 6.8, 11.9),
      segment('Rahul will complete the backend API integration.', 11.9, 17.1),
      segment('by Friday. Priya will finish the front end dashboard by next Wednesday.', 17.1, 22.2),
      segment('Amit will prepare the meeting strategy by Thursday.', 22.2, 27.3),
      segment('The NEAR will test the application and submit a bug report by Saturday.', 27.3, 32.4),
      segment(
        'Our local budget is 5 lakh, I will coordinate with everyone and review progress in our next meeting on Monday at 10am.',
        37.5,
        49.9,
      ),
    ];

    const tasks = extractTasksHeuristic(misheard);
    const testing = tasks.find((task) => /test the application/i.test(task.title));
    expect(testing).toBeTruthy();
    expect(testing?.deadlineText).toBe('Saturday');
    // Never turn transcription garble into a person.
    expect(testing?.assigneeName).toBeUndefined();
    expect(tasks.some((task) => /near/i.test(task.assigneeName || ''))).toBe(false);
  });

  it('preserves the follow-up meeting time stated in the transcript', () => {
    const summary = summarizeHeuristic(corrected);
    const followUp = summary.followUpRecommendations.find((item) =>
      /next (?:review|follow-up)/i.test(item),
    );
    expect(followUp).toMatch(/Monday at 10am/i);
  });

  it('preserves the Indian budget phrase in the summary source sentences', () => {
    const summary = summarizeHeuristic(corrected);
    const combined = [
      summary.executiveSummary,
      ...summary.discussionPoints.map((point) => point.details),
      ...summary.keyTakeaways,
    ].join(' ');
    // Either the budget is surfaced verbatim, or it is simply not selected;
    // it must never be rewritten into a different concept.
    if (combined.includes('budget')) expect(combined).toMatch(/5 lakh/i);
    expect(combined).not.toMatch(/local budget/i);
  });
});

describe('speaker fallback labels', () => {
  it('never returns the old Unknown speaker placeholder', () => {
    expect(fallbackSpeakerName('mic')).toBe('Microphone');
    expect(fallbackSpeakerName('system')).toBe('Meeting audio');
    expect(fallbackSpeakerName('speaker-2')).toBe('Speaker 2');
    expect(fallbackSpeakerName('')).toBe('Speaker');
    expect(fallbackSpeakerName(undefined)).toBe('Speaker');
  });
});
