import { expect, it } from 'vitest';
import { HandHintVisibility } from '../handHints';

it('shows a brief fading hint after looking at the hand and requires looking away before repeating', () => {
  const hints = new HandHintVisibility();
  expect(hints.sample(0, true)).toBe(0);
  expect(hints.sample(0.1, true)).toBe(0);
  hints.sample(0.2, true);
  expect(hints.sample(0.35, true)).toBe(1);
  expect(hints.sample(2.2, true)).toBeGreaterThan(0);
  expect(hints.sample(2.5, true)).toBe(0);
  expect(hints.sample(10, true)).toBe(0);
  hints.sample(10.1, false); hints.sample(10.5, false);
  hints.sample(10.6, true); hints.sample(10.8, true);
  expect(hints.sample(11, true)).toBe(1);
});

it('hides immediately when the hand turns or tracking is lost', () => {
  const hints = new HandHintVisibility();
  hints.sample(0, true); hints.sample(0.2, true);
  expect(hints.sample(0.4, true)).toBe(1);
  expect(hints.sample(0.45, false)).toBe(0);
  hints.reset();
  expect(hints.sample(0.5, true)).toBe(0);
});
