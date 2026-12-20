import { expect, test } from 'bun:test';
import { decisionDirty, decisionKey, voteKey, decisionLabel, emptyDecision, decisionShortcut } from '../app/src/lib/decision-list';

test('a changed recorded decision remains distinct from its unsaved choice and comment', () => {
  const saved = { ...emptyDecision, option: 'By bed', comment: 'Recorded note' };
  expect(decisionLabel({ ...saved, option: 'By task' }, saved)).toBe('Unsaved change: By task. Recorded: Decided: By bed');
  expect(decisionDirty({ ...saved, comment: 'New note' }, saved)).toBe(true);
  expect(decisionDirty(saved, saved)).toBe(false);
  expect(decisionLabel(undefined, { ...emptyDecision, status: 'Deferred' })).toBe('Deferred');
  expect(decisionLabel(undefined, { ...emptyDecision, option: 'No', reason: 'Repair instead' })).toBe('Decided: No (Repair instead)');
  expect(decisionKey('one')).not.toBe(voteKey('one'));
});
test('solo keys never steal typing, modifiers, composing or repeated events', () => {
  const event = { key: 'ArrowRight', defaultPrevented: false, repeat: false, isComposing: false, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
  expect(decisionShortcut(event, false)).toBe('yes');
  expect(decisionShortcut({ ...event, key: 'ArrowLeft' }, false)).toBe('no');
  expect(decisionShortcut({ ...event, key: 's' }, false)).toBe('skip');
  expect(decisionShortcut({ ...event, key: 'z' }, false)).toBe('undo');
  expect(decisionShortcut(event, true)).toBe(null);
  for (const key of ['defaultPrevented', 'repeat', 'isComposing', 'metaKey', 'ctrlKey', 'altKey', 'shiftKey'] as const) expect(decisionShortcut({ ...event, [key]: true }, false)).toBe(null);
});
