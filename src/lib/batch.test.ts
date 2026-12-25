import { describe, expect, it } from 'vitest';
import { buildBatchMessage, parseBatchReply, planBatches } from './batch';
import type { Cue } from './project';

const cues: Cue[] = Array.from({ length: 20 }, (_, i) => ({ id: `c${i}`, start: i * 1000, end: i * 1000 + 900, text: `line ${i + 1}`, tr: i < 10 ? `줄 ${i + 1}` : '' }));
cues[12] = { ...cues[12], text: 'two\nrows', speaker: 'a' };
cues[13] = { ...cues[13], text: '   ' };

describe('translation batches', () => {
  it('builds context before (with translation), lines to do, and context after', () => {
    const msg = buildBatchMessage(cues, [10, 11, 12], [{ id: 'a', name: 'Anna', kind: 'dialogue', color: '#FFFFFF', bold: false, italic: false, position: 'bottom', effect: 'none' }]);
    expect(msg).toContain('[Before]\n- line 3 → 줄 3');
    expect(msg).toContain('- line 10 → 줄 10\n[Translate]\n[11] line 11\n[12] line 12\n[13] 「Anna」 two / rows\n[After]\n- ');
    expect(msg.split('[After]')[1].trim().split('\n').length).toBe(4);
  });

  it('parses numbered replies and restores line breaks', () => {
    const r = parseBatchReply('설명 없이\n[11] 열한째 줄\n  [13] 「Anna」 둘 / 줄\n[12]\n', ['Anna']);
    expect(r.get(11)).toBe('열한째 줄');
    expect(r.get(13)).toBe('둘\n줄');
    expect(r.has(12)).toBe(false);
  });

  it('keeps quotes at the start of a translation and drops copied tags', () => {
    const r = parseBatchReply('[1] 「行くぞ」と言った\n[2] 「Anna」 {thought} 왜지\n[3] 「帰ろう」', ['Anna']);
    expect([r.get(1), r.get(2), r.get(3)]).toEqual(['「行くぞ」と言った', '왜지', '「帰ろう」']);
  });

  it('keeps slashes that are part of the translation', () => {
    const r = parseBatchReply('[1] 24/7 편의점 / A/B 공연\n[2] 그/그녀');
    expect(r.get(1)).toBe('24/7 편의점\nA/B 공연');
    expect(r.get(2)).toBe('그/그녀');
  });

  it('skips empty source lines when planning', () => {
    const b = planBatches(cues, [10, 11, 12, 13, 14], 2);
    expect(b).toEqual([[10, 11], [12, 14]]);
  });
});

import { buildSpeakerMessage, buildSpeakerSystem, parseSpeakerReply, speakerTargets } from './speakerAi';
describe('ai speakers', () => {
  const chars = [
    { id: 'a', name: 'Anna', kind: 'dialogue' as const, color: '#FFFFFF', bold: false, italic: false, position: 'bottom' as const, effect: 'none' as const },
    { id: 'b', name: 'Boris', kind: 'narration' as const, color: '#FFFFFF', bold: false, italic: false, position: 'bottom' as const, effect: 'none' as const },
  ];
  it('builds prompts with voices and confirmed speakers as hints', () => {
    const cs: Cue[] = [
      { id: '1', start: 0, end: 1, text: 'Hi Boris', tr: '', speaker: 'a' },
      { id: '2', start: 1, end: 2, text: 'Hello', tr: '', voice: 'v1' },
    ];
    const sys = buildSpeakerSystem({ general: '', work: '', characters: 'Anna는 Boris의 딸', notes: '' }, chars);
    expect(sys).toContain('2. Boris (Narration)');
    expect(sys).toContain('Anna는 Boris의 딸');
    const msg = buildSpeakerMessage(cs, [1], chars, [{ id: 'v1', label: 'A', name: '' }]);
    expect(msg).toBe('- Hi Boris ⇒ 1\n[2] (Voice A) Hello');
  });
  it('parses replies and finds targets', () => {
    const r = parseSpeakerReply('[2] 2\n[3] ?\n[4] 7\n[5] 1번', chars);
    expect(r.get(2)).toBe('b');
    expect(r.get(3)).toBeNull();
    expect(r.get(4)).toBeNull();
    expect(r.get(5)).toBe('a');
    const cs: Cue[] = [
      { id: '1', start: 0, end: 1, text: 'x', tr: '', speaker: 'a' },
      { id: '2', start: 0, end: 1, text: 'y', tr: '', speaker: 'a', speakerState: 'suggested' },
      { id: '3', start: 0, end: 1, text: 'z', tr: '' },
    ];
    expect(speakerTargets(cs)).toEqual([1, 2]);
  });
});
