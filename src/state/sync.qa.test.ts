import { beforeEach, expect, it } from 'vitest';
import { createProject } from '../lib/project';
import { get, set } from './store';
import { resetHistory, undo, redo } from './edit';
import { nudge } from './sync';

beforeEach(() => {
  const p = createProject('G');
  p.cues = [
    { id: 'a', start: 1000, end: 2000, text: 'A', tr: '' },
    { id: 'b', start: 3000, end: 4000, text: 'B', tr: '' },
  ];
  set({ project: p, selectedCue: 1, job: null, flow: null, settings: { ...get().settings, syncStep: 100 } });
  resetHistory();
});

it('A repeat press after undo is undone separately (not mixed with the earlier step)', () => {
  nudge('line', 1);
  nudge('line', 1);
  undo();
  expect(get().project.cues[1].start).toBe(3000);
  nudge('line', -1);
  expect(get().project.cues[1].start).toBe(2900);
  undo();
  expect(get().project.cues[1].start).toBe(3000);
  redo();
  expect(get().project.cues[1].start).toBe(2900);
});

import { editCues } from './edit';
it('With another edit before it, undoing the repeat press keeps that edit', () => {
  editCues('rename', (c) => c.map((x, i) => (i === 0 ? { ...x, text: 'A2' } : x)));
  nudge('line', 1);
  nudge('line', 1);
  undo();
  nudge('line', -1);
  undo();
  expect(get().project.cues[1].start).toBe(3000);
  expect(get().project.cues[0].text).toBe('A2');
});

import { nudgedFor } from './sync';
it('The nudge total runs only while pressing repeatedly; another edit resets it to 0', () => {
  nudge('line', -1);
  nudge('line', -1);
  expect(nudgedFor(null)).toBe(-200);
  editCues('shift all', (c) => c.map((x) => ({ ...x, start: x.start + 1500, end: x.end + 1500 })));
  expect(nudgedFor(null)).toBe(0);
  nudge('line', -1);
  expect(nudgedFor(null)).toBe(-100);
  undo();
  expect(nudgedFor(null)).toBe(0);
});
