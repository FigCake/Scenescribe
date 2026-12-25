import { beforeEach, describe, expect, it } from 'vitest';
import { createProject } from '../lib/project';
import { get, set } from './store';
import { editCues, resetHistory, undo } from './edit';
import { applyViewDelay, changeViewDelay, nudge, nudgedFor } from './sync';

describe('Sync buttons (this line / all after)', () => {
  beforeEach(() => {
    const p = createProject('G');
    p.cues = [
      { id: 'a', start: 1000, end: 2000, text: 'A', tr: '' },
      { id: 'b', start: 3000, end: 4000, text: 'B', tr: '' },
      { id: 'c', start: 5000, end: 6000, text: 'C', tr: '' },
    ];
    set({ project: p, selectedCue: 1, job: null, flow: null });
    set({ settings: { ...get().settings, syncStep: 100 } });
    resetHistory();
  });

  const starts = () => get().project.cues.map((c) => c.start);

  it('Repeated presses on the same line undo in one step', () => {
    nudge('line', -1);
    nudge('line', -1);
    nudge('line', -1);
    expect(starts()).toEqual([1000, 2700, 5000]);
    expect(get().nudged).toEqual({ key: 'line:b', origin: 3000 });
    expect(nudgedFor(null)).toBe(-300);
    undo();
    expect(starts()).toEqual([1000, 3000, 5000]);
  });

  it('A different range or another edit in between undoes separately', () => {
    nudge('line', 1);
    nudge('after', 1);
    expect(starts()).toEqual([1000, 3200, 5100]);
    undo();
    expect(starts()).toEqual([1000, 3100, 5000]);
    nudge('line', 1);
    editCues('other', (c) => c.map((x) => ({ ...x })));
    nudge('line', 1);
    undo();
    expect(starts()).toEqual([1000, 3200, 5000]);
  });

  it('Stops at the previous line', () => {
    set({ settings: { ...get().settings, syncStep: 1000 } });
    nudge('line', -1);
    nudge('line', -1);
    expect(starts()).toEqual([1000, 2000, 5000]);
    expect(get().status?.kind).toBe('warn');
  });

  it('View-only delay does not change the file; applying it moves every line', () => {
    changeViewDelay(1);
    changeViewDelay(1);
    expect(get().viewDelay).toBe(200);
    expect(get().viewDelayOpen).toBe(true);
    expect(starts()).toEqual([1000, 3000, 5000]);
    applyViewDelay();
    expect(starts()).toEqual([1200, 3200, 5200]);
    expect(get().viewDelay).toBe(0);
    undo();
    expect(starts()).toEqual([1000, 3000, 5000]);
  });
});
