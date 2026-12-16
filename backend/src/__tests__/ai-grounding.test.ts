import { describe, expect, it } from 'vitest';
import {
  groundExtractedTasks,
  groundSummaryPayload,
} from '../services/ai/ai.service';
import { extractTasksHeuristic, summarizeHeuristic } from '../services/ai/heuristic';
import { mergeAnalysisSegments } from '../services/transcript.service';
import type { AnalysisSegment, ExtractedTask, SummaryPayload } from '../services/ai/types';

function segment(
  text: string,
  startTime: number,
  endTime = startTime + 4,
  speaker = 'Microphone',
): AnalysisSegment {
  return { text, speaker, startTime, endTime };
}

/**
 * Exact reported meeting scenario: every named owner and deadline appears in
 * the transcript, with one sentence packing two separate assignments together.
 */
const reportedMeeting: AnalysisSegment[] = [
  segment('Rahul will complete the backend development by Friday.', 0),
  segment(
    'Manish will finish the frontend design by Saturday, and Shubh will handle API integration and testing by Sunday.',
    5,
    10,
  ),
  segment('We have decided to use MongoDB for the database.', 12),
  segment('Our next meeting is on Monday to review the progress.', 16, 20),
];

describe('reported meeting regression: ownership, deadlines and distinct sections', () => {
  it('extracts Rahul, Manish and Shubh with their own deadlines and work', () => {
    const tasks = extractTasksHeuristic(reportedMeeting);
    const byOwner = new Map(tasks.map((task) => [task.assigneeName, task]));

    expect(tasks).toHaveLength(3);
    expect(byOwner.get('Rahul')?.title).toMatch(/backend development/i);
    expect(byOwner.get('Rahul')?.deadlineText).toBe('Friday');
    expect(byOwner.get('Manish')?.title).toMatch(/frontend design/i);
    expect(byOwner.get('Manish')?.deadlineText).toBe('Saturday');
    expect(byOwner.get('Shubh')?.title).toMatch(/API integration and testing/i);
    expect(byOwner.get('Shubh')?.deadlineText).toBe('Sunday');
    // The Shubh assignment must not stay folded into Manish's description.
    expect(byOwner.get('Manish')?.context).not.toMatch(/Shubh/i);
    expect(tasks.some((task) => !task.assigneeName)).toBe(false);
  });

  it('keeps heuristic summary sections distinct and grounded in real segments', () => {
    const summary = summarizeHeuristic(reportedMeeting);
    const startTimes = new Set(reportedMeeting.map((item) => item.startTime));

    expect(summary.decisions).toEqual([
      expect.objectContaining({ text: expect.stringMatching(/MongoDB/i), timestamp: 12 }),
    ]);
    // Task sentences belong to Action Items, not discussion points/takeaways.
    const discussionText = [
      summary.executiveSummary,
      ...summary.discussionPoints.map((point) => point.details),
      ...summary.keyTakeaways,
    ].join(' ');
    expect(summary.discussionPoints.map((point) => point.details).join(' ')).not.toMatch(
      /Rahul will complete|Manish will finish|Shubh will handle|MongoDB/i,
    );
    expect(summary.keyTakeaways.join(' ')).not.toMatch(/MongoDB/i);
    expect(discussionText).not.toMatch(/undefined/i);
    expect(summary.topics).not.toContain('Will');

    for (const point of summary.discussionPoints) {
      if (point.timestamp !== undefined) expect(startTimes.has(point.timestamp)).toBe(true);
    }
    for (const decision of summary.decisions) {
      if (decision.timestamp !== undefined) expect(startTimes.has(decision.timestamp)).toBe(true);
    }
    const timestamps = summary.discussionPoints
      .map((point) => point.timestamp)
      .filter((value): value is number => value !== undefined);
    expect([...timestamps].sort((a, b) => a - b)).toEqual(timestamps);
  });
});

describe('LLM output grounding', () => {
  const segments: AnalysisSegment[] = [
    segment('The analytics dashboard is slow for new accounts.', 70, 75, 'Daniel'),
    segment('Rahul will finish the backend report by Monday.', 10, 15, 'Rahul'),
    segment('We agreed to launch the pricing page on Friday.', 30, 34, 'Priya'),
  ];

  function summaryPayload(): SummaryPayload {
    return {
      executiveSummary: 'The team discussed pricing and reporting.',
      overview: 'Pricing and reporting review.',
      topics: ['Pricing', 'Reporting'],
      discussionPoints: [
        {
          topic: 'Dashboard performance',
          details: 'The analytics dashboard is slow for new accounts.',
          timestamp: 10, // wrong segment
        },
        {
          topic: 'Backend report',
          details: 'Rahul will finish the backend report by Monday.',
          timestamp: 30, // wrong segment
        },
        {
          topic: 'Pricing decision',
          details: 'We agreed to launch the pricing page on Friday.',
          timestamp: 1, // duplicates the decision section
        },
        {
          topic: 'Unrelated tangent',
          details: 'A completely unrelated overseas marketing campaign was mentioned.',
          timestamp: 88, // no supporting segment
        },
      ],
      keyTakeaways: [
        'The analytics dashboard is slow for new accounts.',
        'The pricing page launch was agreed for Friday.',
      ],
      decisions: [
        { text: 'The pricing page launch is agreed for Friday.', timestamp: 999 },
        { text: 'We agreed to launch the pricing page on Friday.', timestamp: 2 },
      ],
      problems: ['The analytics dashboard is slow for new accounts.'],
      unresolvedQuestions: [],
      quotes: [
        {
          text: 'The analytics dashboard is slow for new accounts.',
          speaker: 'Wrong Name',
          timestamp: 500,
        },
      ],
      nextSteps: [],
      followUpRecommendations: [],
      speakers: [],
    };
  }

  it('snaps timestamps to the supporting segment, omits unreliable ones and sorts chronologically', () => {
    const grounded = groundSummaryPayload(summaryPayload(), segments);

    expect(grounded.decisions).toEqual([
      { text: 'The pricing page launch is agreed for Friday.', timestamp: 30 },
    ]);
    // The backend report sentence is an action item ("Rahul will finish…"),
    // so it is not repeated in discussion points.
    expect(grounded.discussionPoints).toEqual([
      {
        topic: 'Dashboard performance',
        details: 'The analytics dashboard is slow for new accounts.',
        timestamp: 70,
      },
      {
        topic: 'Unrelated tangent',
        details: 'A completely unrelated overseas marketing campaign was mentioned.',
        timestamp: undefined,
      },
    ]);
    // No duplicate across decisions / discussion points / key takeaways.
    expect(grounded.keyTakeaways).toEqual([]);
    expect(grounded.quotes).toEqual([
      {
        text: 'The analytics dashboard is slow for new accounts.',
        speaker: 'Daniel',
        timestamp: 70,
      },
    ]);
  });

  it('corrects missing, wrong and invented assignees from the supporting clause', () => {
    const tasks: ExtractedTask[] = [
      {
        title: 'Backend development',
        priority: 'medium',
        dependencies: [],
        context: 'Rahul will complete the backend development by Friday.',
        sourceTimestamp: 999,
      },
      {
        title: 'API integration and testing',
        assigneeName: 'Manish',
        priority: 'medium',
        dependencies: [],
        context: 'Shubh will handle API integration and testing by Sunday.',
        sourceTimestamp: 999,
      },
      {
        title: 'Frontend design',
        assigneeName: 'Priya',
        priority: 'medium',
        dependencies: [],
        context: 'Manish will finish the frontend design by Saturday',
        sourceTimestamp: 90,
      },
      {
        title: 'Unrelated invented task',
        assigneeName: 'Priya',
        priority: 'medium',
        dependencies: [],
        context: 'The weather is nice today.',
        sourceTimestamp: 100,
      },
    ];

    const grounded = groundExtractedTasks(tasks, reportedMeeting);
    const [backend, api, frontend, invented] = grounded;

    expect(backend.assigneeName).toBe('Rahul');
    expect(backend.sourceTimestamp).toBe(0);
    expect(api.assigneeName).toBe('Shubh');
    expect(api.sourceTimestamp).toBe(5);
    expect(frontend.assigneeName).toBe('Manish');
    expect(frontend.sourceTimestamp).toBe(5);
    // Ungrounded task keeps no fabricated owner, quote or timestamp.
    expect(invented.assigneeName).toBeUndefined();
    expect(invented.sourceTimestamp).toBeUndefined();
    expect(invented.context).toBeUndefined();
  });

  it('leaves genuinely ownerless work unassigned and resolves self-commitments from the speaker', () => {
    const ownerlessSegment = segment('Our next meeting is on Monday to review the progress.', 20);
    const selfCommit = segment("I'll send the revised contract to legal tomorrow.", 30, 34, 'Elena');
    const segmentsWithSelf = [...reportedMeeting, ownerlessSegment, selfCommit];

    const grounded = groundExtractedTasks(
      [
        {
          title: 'Review the progress',
          assigneeName: 'Not A Real Person',
          priority: 'medium',
          dependencies: [],
          context: ownerlessSegment.text,
          sourceTimestamp: 20,
        },
        {
          title: 'Send the revised contract',
          priority: 'medium',
          dependencies: [],
          context: selfCommit.text,
          sourceTimestamp: 30,
        },
      ],
      segmentsWithSelf,
    );

    expect(grounded[0].assigneeName).toBeUndefined();
    expect(grounded[1].assigneeName).toBe('Elena');
  });
});

describe('recorded-meeting regressions: clause ownership, timestamps, follow-ups and dedupe', () => {
  // Reproduces the manually tested recording where ASR heard "Shubh" as
  // "should" and merged it into the previous speaker's sentence. The API task
  // must not inherit Manish from the nearby clause.
  const coupledClauses = mergeAnalysisSegments([
    segment('Manish will finish the frontend design by Saturday, and', 17.4, 20.2),
    segment('should will handle the API integration and testing by Sunday.', 23.2, 33.5),
  ]);

  it('never assigns a garbled ownerless clause to the nearby named person', () => {
    const tasks = extractTasksHeuristic(coupledClauses);
    const frontend = tasks.find((task) => /frontend design/i.test(task.title));
    const api = tasks.find((task) => /API integration/i.test(task.title));

    expect(frontend).toEqual(
      expect.objectContaining({ assigneeName: 'Manish', deadlineText: 'Saturday' }),
    );
    expect(frontend?.context).not.toMatch(/API integration/i);
    expect(api).toBeTruthy();
    expect(api?.assigneeName).toBeUndefined();
    expect(api?.deadlineText).toBe('Sunday');
    expect(api?.title).not.toMatch(/^will\b/i);

    // A model guess of Manish against the full sentence must be cleared too.
    const grounded = groundExtractedTasks(
      [
        {
          title: 'API integration and testing',
          assigneeName: 'Manish',
          priority: 'medium',
          dependencies: [],
          context: coupledClauses[0].text,
          sourceTimestamp: 17,
        },
      ],
      coupledClauses,
    );
    expect(grounded[0].assigneeName).toBeUndefined();
    expect(grounded[0].sourceTimestamp).toBe(23);
    expect(grounded[0].context).toMatch(/handle the API integration/i);
    expect(grounded[0].context).not.toMatch(/Manish/i);
  });

  it('extracts review meeting dates from the transcript without inventing them', () => {
    const segments = mergeAnalysisSegments([
      segment('Rahul will complete the backend development by Friday.', 11.2, 14.8),
      segment('Manish will finish the frontend design by Saturday, and', 17.4, 20.2),
      segment('Shubh will handle the API integration and testing by Sunday.', 23.2, 33.5),
      segment('We have decided to use MongoDB as our database.', 33.7, 36.0),
      segment('The main priority is to fix all authentication issues before deployment.', 36.5, 40.0),
      segment(
        'Everyone should complete their assigned task before our next review meeting on Monday.',
        40.0,
        45.4,
      ),
    ]);
    const summary = summarizeHeuristic(segments);
    const review = summary.followUpRecommendations.find((item) => /next review/i.test(item));

    expect(review).toBeDefined();
    expect(review).toMatch(/Monday/);
    expect(review).toMatch(/0:40/);
    // Follow-up chatter is not repeated as a discussion point.
    expect(summary.discussionPoints.some((point) => /next review meeting/i.test(point.details))).toBe(false);

    const llmPayload = {
      ...summary,
      discussionPoints: [],
      keyTakeaways: [],
      decisions: [],
      followUpRecommendations: ['Schedule the next review meeting on Friday.'],
    };
    const grounded = groundSummaryPayload(llmPayload, segments);
    // A model-invented day ("Friday" is a task deadline, not the review day)
    // must not replace the explicit Monday review meeting.
    expect(grounded.followUpRecommendations.some((item) => /Monday/.test(item))).toBe(true);
    expect(grounded.followUpRecommendations.some((item) => /Friday/.test(item))).toBe(false);
  });

  it('gives merged transcripts distinct grounded timestamps instead of one block timestamp', () => {
    // ASR fragments merge into one analysis block, but the original parts keep
    // their own timestamps (6s, 10s and 18s).
    const merged = mergeAnalysisSegments([
      segment('The onboarding flow is slow for new accounts and the', 6, 10),
      segment('activation drop is caused by slow exports.', 10, 15),
      segment(
        'customers also asked for weekly email reports and clearer permission controls.',
        18,
        24,
      ),
      segment('The design team reviewed the empty states and simplified the setup checklist.', 25, 30),
      segment('Support tickets mention confusion about workspace permissions and invite links.', 35, 40),
      segment('We decided to prioritise authentication fixes before the next release.', 45, 50),
      segment('There is a risk the migration could delay the launch window.', 55, 60),
    ]);
    const summary = summarizeHeuristic(merged);
    const timestamps = summary.discussionPoints
      .map((point) => point.timestamp)
      .filter((value): value is number => typeof value === 'number');

    expect(summary.discussionPoints.length).toBeGreaterThanOrEqual(2);
    expect(timestamps).toContain(6);
    expect(timestamps).toContain(18);
    expect(new Set(timestamps).size).toBe(timestamps.length);

    // LLM grounding also snaps each claim to the supporting part, not the
    // first timestamp of the merged block.
    const grounded = groundSummaryPayload(
      {
        ...summary,
        discussionPoints: [
          {
            topic: 'Activation drop',
            details: 'The activation drop is caused by slow exports.',
            timestamp: 15,
          },
          {
            topic: 'Email reports',
            details: 'Customers asked for weekly email reports and clearer permission controls.',
            timestamp: 6,
          },
        ],
        decisions: [],
        keyTakeaways: [],
        followUpRecommendations: [],
      },
      merged,
    );
    expect(grounded.discussionPoints.map((point) => point.timestamp)).toEqual([10, 18]);
  });

  it('does not repeat action items in decisions, discussion points or takeaways', () => {
    const segments = mergeAnalysisSegments([
      segment('Rahul will complete the backend development by Friday.', 11, 15),
      segment('We have decided to use MongoDB as our database.', 30, 34),
      segment('The main priority is to fix all authentication issues before deployment.', 36, 40),
    ]);
    const payload: SummaryPayload = {
      executiveSummary: 'The team reviewed backend work and chose MongoDB.',
      overview: 'Project review.',
      topics: ['Backend', 'Database'],
      discussionPoints: [
        {
          topic: 'Backend development',
          details: 'Rahul will complete the backend development by Friday.',
          timestamp: 11,
        },
        {
          topic: 'Authentication priority',
          details: 'The main priority is to fix all authentication issues before deployment.',
          timestamp: 36,
        },
      ],
      keyTakeaways: ['Rahul will complete the backend development by Friday.'],
      decisions: [
        { text: 'Rahul will complete the backend development by Friday.', timestamp: 11 },
        { text: 'We have decided to use MongoDB as our database.', timestamp: 30 },
      ],
      problems: [],
      unresolvedQuestions: [],
      quotes: [],
      nextSteps: [],
      followUpRecommendations: [],
      speakers: [],
    };

    const grounded = groundSummaryPayload(payload, segments);
    expect(grounded.decisions.map((decision) => decision.text)).toEqual([
      'We have decided to use MongoDB as our database.',
    ]);
    expect(grounded.discussionPoints.map((point) => point.details)).toEqual([
      'The main priority is to fix all authentication issues before deployment.',
    ]);
    expect(grounded.keyTakeaways).toEqual([]);
  });

  it('splits assignments across malformed ASR clauses without borrowing owners or deadlines', () => {
    // Reproduces the stored manual-test transcript where punctuation dropped
    // between Manish's sentence and the garbled "should will handle…" clause.
    const segments = mergeAnalysisSegments([
      segment(
        'Manish will finish the front-end design by Saturday should will handle the API integration and testing by Sunday, we have decided to use MongoDB as our database.',
        13.125,
        36,
      ),
    ]);
    const tasks = extractTasksHeuristic(segments);
    const frontend = tasks.find((task) => /front-end design/i.test(task.title));
    const api = tasks.find((task) => /API integration/i.test(task.title));

    expect(frontend).toEqual(
      expect.objectContaining({ assigneeName: 'Manish', deadlineText: 'Saturday' }),
    );
    expect(frontend?.context).not.toMatch(/API integration|Sunday/i);
    expect(api).toBeTruthy();
    expect(api?.assigneeName).toBeUndefined();
    expect(api?.deadlineText).toBe('Sunday');
    expect(tasks.some((task) => /MongoDB/i.test(task.title))).toBe(false);
  });

  it('cites the constituent part timestamp for a clause inside a merged block and for the follow-up', () => {
    const segments = mergeAnalysisSegments([
      segment('Shubh will handle the...', 20.82, 23.16),
      segment(
        'API integration and testing by Sunday, we have decided to use MongoDB as a database.',
        23.16,
        33.56,
      ),
      segment('The main priority is', 33.56, 35.01),
      segment(
        'to fix all authentication issues before deployment, everyone should complete their assigned task',
        35.11,
        42.41,
      ),
      segment('before our next review meeting on Monday.', 42.41, 45.47),
    ]);
    const tasks = extractTasksHeuristic(segments);
    const api = tasks.find((task) => /API integration/i.test(task.title));
    const group = tasks.find((task) => /assigned task/i.test(task.title));
    expect(api).toEqual(
      expect.objectContaining({ assigneeName: 'Shubh', sourceTimestamp: 21, deadlineText: 'Sunday' }),
    );
    expect(group?.sourceTimestamp).toBe(35);

    const summary = summarizeHeuristic(segments);
    const decision = summary.decisions.find((item) => /MongoDB/i.test(item.text));
    expect(decision?.timestamp).toBe(23);
    const review = summary.followUpRecommendations.find((item) => /Next review/i.test(item));
    expect(review).toMatch(/Monday/);
    expect(review).toMatch(/0:42/);
  });
});

describe('adjacent-segment task context', () => {
  it('keeps a subjectless continuation and its deadline with the preceding owner', () => {
    const merged = mergeAnalysisSegments([
      segment('Shub will handle API integration.', 22, 25),
      segment('Database testing by Saturday.', 26, 29),
    ]);

    expect(merged).toHaveLength(1);
    expect(merged[0].text).toMatch(/API integration and database testing by Saturday/i);

    const tasks = extractTasksHeuristic(merged);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toEqual(
      expect.objectContaining({ assigneeName: 'Shub', deadlineText: 'Saturday' }),
    );
    expect(tasks[0].title).toMatch(/API integration/i);
    expect(tasks[0].title).toMatch(/database testing/i);
    expect(tasks[0].title).not.toMatch(/by saturday/i);
    // The merged task cites the segment where it starts, not the later fragment.
    expect(tasks[0].sourceTimestamp).toBe(22);
  });

  it('does not attach a continuation spoken by another capture source', () => {
    const merged = mergeAnalysisSegments([
      segment('Shub will handle API integration.', 22, 25, 'Microphone'),
      segment('Database testing by Saturday.', 26, 29, 'Meeting audio'),
    ]);
    expect(merged).toHaveLength(2);

    const tasks = extractTasksHeuristic(merged);
    const api = tasks.find((task) => /API integration/i.test(task.title));
    expect(api).toEqual(expect.objectContaining({ assigneeName: 'Shub' }));
    expect(api?.deadlineText).toBeUndefined();
    expect(tasks.some((task) => /database testing/i.test(task.title))).toBe(false);
  });

  it('does not merge a new named assignment or an imperative instruction', () => {
    const named = mergeAnalysisSegments([
      segment('Shub will handle API integration.', 22, 25),
      segment('Priya will handle database testing by Saturday.', 26, 29),
    ]);
    expect(named).toHaveLength(2);
    expect(extractTasksHeuristic(named)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ assigneeName: 'Shub', deadlineText: undefined }),
        expect.objectContaining({ assigneeName: 'Priya', deadlineText: 'Saturday' }),
      ]),
    );

    const imperative = mergeAnalysisSegments([
      segment('Shub will handle API integration.', 22, 25),
      segment('Review the pricing page by Monday.', 26, 29),
    ]);
    expect(imperative).toHaveLength(2);
    expect(extractTasksHeuristic(imperative)).toHaveLength(1);
  });

  it('inherits the speaker for a self-commitment continuation', () => {
    const merged = mergeAnalysisSegments([
      segment('I will handle API integration.', 22, 25, 'Elena'),
      segment('Database testing by Saturday.', 26, 29, 'Elena'),
    ]);
    expect(merged).toHaveLength(1);
    expect(extractTasksHeuristic(merged)[0]).toEqual(
      expect.objectContaining({ assigneeName: 'Elena', deadlineText: 'Saturday' }),
    );
  });

  it('grounds a model-extracted continuation with the preceding owner', () => {
    const merged = mergeAnalysisSegments([
      segment('Shub will handle API integration.', 22, 25),
      segment('Database testing by Saturday.', 26, 29),
    ]);
    const grounded = groundExtractedTasks(
      [
        {
          title: 'Database testing',
          description: 'Database testing by Saturday.',
          priority: 'medium',
          dependencies: [],
          deadlineText: 'Saturday',
          context: 'Database testing by Saturday.',
          sourceTimestamp: 26,
        },
      ],
      merged,
    );
    expect(grounded[0]).toEqual(
      expect.objectContaining({ assigneeName: 'Shub', deadlineText: 'Saturday' }),
    );
    expect(grounded[0].context).toMatch(/API integration/i);
  });

  it('does not fold a second deadline into a task that already has one', () => {
    const merged = mergeAnalysisSegments([
      segment('Priya will finish the frontend by Saturday.', 22, 25),
      segment('Database testing by Sunday.', 26, 29),
    ]);
    expect(merged).toHaveLength(2);
    const tasks = extractTasksHeuristic(merged);
    const frontend = tasks.find((task) => /frontend/i.test(task.title));
    expect(frontend?.deadlineText).toBe('Saturday');
    expect(tasks.some((task) => /database testing/i.test(task.title))).toBe(false);
  });
});

describe('accidental repetition and follow-up details', () => {
  it('collapses duplicate content words without removing intentional repetition', () => {
    const tasks = extractTasksHeuristic([
      segment('Shub will review the documentation documentation by Friday.', 22, 26),
    ]);
    expect(tasks[0].title).toMatch(/documentation/i);
    expect(tasks[0].title).not.toMatch(/documentation documentation/i);
    expect(tasks[0].deadlineText).toBe('Friday');

    const summary = summarizeHeuristic([
      segment('The documentation documentation is very very important before the launch.', 30, 35),
    ]);
    const summaryText = [
      summary.executiveSummary,
      ...summary.discussionPoints.map((point) => point.details),
      ...summary.keyTakeaways,
    ].join(' ');
    expect(summaryText).not.toMatch(/documentation documentation/i);
    expect(summaryText).toMatch(/very very/i);
  });

  it('preserves an explicitly stated follow-up time', () => {
    const summary = summarizeHeuristic([
      segment(
        'Our total budget is 5 lakh, I will coordinate with everyone and review progress in our next meeting on Monday at 10am.',
        37.5,
        49.9,
      ),
    ]);
    const followUp = summary.followUpRecommendations.find((item) =>
      /next (?:review|follow-up)/i.test(item),
    );
    expect(followUp).toMatch(/Monday at 10am/i);
    expect(followUp).toMatch(/0:3[78]/);
  });

  it('supports time-first follow-ups and never invents a missing time', () => {
    const timeFirst = summarizeHeuristic([
      segment('Let us schedule the follow-up call at 3 pm on Friday.', 10, 15),
    ]);
    expect(timeFirst.followUpRecommendations.some((item) => /Friday at 3 pm/i.test(item))).toBe(true);

    const dayOnly = summarizeHeuristic([segment('Our next meeting is on Monday.', 16, 20)]);
    const followUp = dayOnly.followUpRecommendations.find((item) =>
      /next (?:review|follow-up)/i.test(item),
    );
    expect(followUp).toMatch(/Monday/);
    expect(followUp).not.toMatch(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/i);
  });
});

describe('raw transcript regression: run-on ASR clauses keep tasks and decisions', () => {
  // Exact transcript supplied from the failing manual test. ASR dropped the
  // punctuation between the Manish task, the MongoDB decision and the next
  // meeting, which used to make one giant analysis sentence.
  const rawTranscript: AnalysisSegment[] = [
    segment('Good afternoon, everyone.', 2.045, 4.045),
    segment('Rahul will complete the authentication module by Thursday.', 8.045, 12.045),
    segment('Preah will fix front-end bugs by Friday.', 12.175, 19.715),
    segment('Shub will handle API integration and database testing by Friday.', 19.715, 24.265),
    segment(
      'Saturday Manish will prepare the deployment documentation by Sunday we have decided to',
      24.265,
      31.985,
    ),
    segment('use MongoDB instead of MySQL our next meeting', 31.985, 36.145),
    segment('is scheduled for Monday at 10 a.', 36.345, 38.835),
    segment('Thank you everyone.', 39.165, 40.165),
  ];
  const merged = mergeAnalysisSegments(rawTranscript);

  it('extracts all four assignments with the correct deadlines', () => {
    expect(merged.some((item) => item.text === 'Thank you everyone.')).toBe(true);
    expect(merged.find((item) => /10 a\./.test(item.text))?.text).not.toMatch(/Thank you/i);

    const tasks = extractTasksHeuristic(merged);
    expect(tasks).toHaveLength(4);
    expect(tasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ assigneeName: 'Rahul', deadlineText: 'Thursday' }),
        expect.objectContaining({ assigneeName: 'Preah', deadlineText: 'Friday' }),
        expect.objectContaining({
          assigneeName: 'Shub',
          deadlineText: 'Friday',
          title: expect.stringMatching(/API integration and database testing/i),
        }),
        expect.objectContaining({
          assigneeName: 'Manish',
          deadlineText: 'Sunday',
          title: expect.stringMatching(/deployment documentation/i),
        }),
      ]),
    );
    const manish = tasks.find((task) => task.assigneeName === 'Manish');
    expect(manish?.context).not.toMatch(/MongoDB|next meeting|Thank you/i);
  });

  it('keeps the MongoDB decision and the complete Monday schedule', () => {
    const summary = summarizeHeuristic(merged);
    expect(summary.decisions).toEqual([
      expect.objectContaining({
        text: expect.stringMatching(/MongoDB/i),
        timestamp: 24,
      }),
    ]);
    const followUp = summary.followUpRecommendations.find((item) =>
      /next (?:review|follow-up)/i.test(item),
    );
    expect(followUp).toMatch(/Monday at 10am/i);
    expect(followUp).not.toMatch(/Saturday/);
  });

  it('corrects model output contaminated by the unpunctuated run-on', () => {
    const grounded = groundSummaryPayload(
      {
        executiveSummary: 'The team assigned work and chose a database.',
        overview: 'Sprint planning.',
        discussionPoints: [
          {
            topic: 'Deployment documentation',
            details: 'Manish will prepare the deployment documentation on Saturday.',
            timestamp: 24,
          },
        ],
        keyTakeaways: [],
        decisions: [{ text: 'The team decided to use MongoDB instead of MySQL.', timestamp: 24 }],
        problems: [],
        unresolvedQuestions: [],
        quotes: [],
        nextSteps: [],
        followUpRecommendations: ['Next meeting is scheduled for Monday at 10 a.m.'],
        topics: [],
        speakers: [],
      } as SummaryPayload,
      merged,
    );

    expect(grounded.decisions).toEqual([
      expect.objectContaining({
        text: expect.stringMatching(/MongoDB/i),
        timestamp: 32,
      }),
    ]);
    expect(grounded.discussionPoints.some((point) => /MongoDB/i.test(point.details))).toBe(false);
    expect(grounded.followUpRecommendations.some((item) => /Monday at 10am/i.test(item))).toBe(true);
    expect(grounded.followUpRecommendations.some((item) => /Saturday/.test(item))).toBe(false);
  });

  it('repairs a model deadline that swallowed the following decision clause', () => {
    const grounded = groundExtractedTasks(
      [
        {
          title: 'Prepare the deployment documentation',
          description:
            'Manish will prepare the deployment documentation by Sunday we have decided to use MongoDB instead of MySQL.',
          assigneeName: 'Manish',
          deadlineText: 'Sunday we have decided',
          context:
            'Manish will prepare the deployment documentation by Sunday we have decided to use MongoDB instead of MySQL our next meeting is scheduled for Monday at 10 a.',
          priority: 'medium',
          dependencies: [],
          sourceTimestamp: 24,
        },
      ],
      merged,
    );

    expect(grounded[0]).toEqual(
      expect.objectContaining({ assigneeName: 'Manish', deadlineText: 'Sunday' }),
    );
    expect(grounded[0].context).not.toMatch(/MongoDB|next meeting/i);
  });
});
