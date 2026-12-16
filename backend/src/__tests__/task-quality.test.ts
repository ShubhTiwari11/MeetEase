import { describe, expect, it } from 'vitest';
import { isTentativeSuggestion } from '../services/ai/ai.service';
import type { ExtractedTask } from '../services/ai/types';

function task(partial: Partial<ExtractedTask>): ExtractedTask {
  return {
    title: 'Consider a new logo',
    priority: 'medium',
    dependencies: [],
    suggested: false,
    ...partial,
  };
}

describe('task quality filters', () => {
  it('drops ownerless, deadline-less brainstorming suggestions', () => {
    expect(
      isTentativeSuggestion(
        task({
          title: 'Consider a new logo',
          description: 'Also, we should maybe consider a new logo at some point.',
          suggested: true,
        }),
      ),
    ).toBe(true);
  });

  it('drops ownerless brainstorming even when a vague timeframe is mentioned', () => {
    expect(
      isTentativeSuggestion(
        task({
          title: 'Migrate the billing tables',
          description: 'We could maybe migrate the billing tables next month.',
          deadlineText: 'next month',
          suggested: true,
        }),
      ),
    ).toBe(true);
  });

  it('keeps a tentative idea once a real owner is assigned', () => {
    expect(
      isTentativeSuggestion(
        task({
          title: 'Explore a new logo',
          assigneeName: 'Meera',
          description: 'Meera could explore a new logo next month.',
          suggested: true,
        }),
      ),
    ).toBe(false);
  });

  it('keeps concrete work without an owner or deadline', () => {
    expect(
      isTentativeSuggestion(
        task({
          title: 'Fix the billing retry bug',
          description: 'The billing retry bug still breaks checkout.',
        }),
      ),
    ).toBe(false);
  });
});
