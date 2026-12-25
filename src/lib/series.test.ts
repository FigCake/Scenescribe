import { describe, expect, it } from 'vitest';
import { applySeries, parseSeries, serializeSeries } from './series';
import { createProject, serializeProject } from '../lib/project';

function ep1() {
  const p = createProject('기본 지침 1화');
  p.prompts = { general: '기본 지침 1화', work: '작은 항구 마을', characters: '클라라 → 메이슨: 존댓말', notes: '' };
  p.characters = [{ id: 'c1', name: '클라라', kind: 'dialogue', color: '#FF8800', bold: true, italic: false, position: 'bottom', effect: 'fade' }];
  p.glossary = [{ source: 'Mason', target: '메이슨' }];
  p.recognitionHints = 'Mason, Oakfield';
  p.subtitleRules = { perLine: 15, maxLines: 2, cps: 10 };
  return p;
}

describe('Series work', () => {
  it('Exporting to .scenescribe-series and reading back keeps the settings', () => {
    const s = parseSeries(serializeSeries(ep1(), '예시 영화'), 'G');
    expect(s.title).toBe('예시 영화');
    expect(s.characters[0]).toMatchObject({ name: '클라라', color: '#FF8800', effect: 'fade' });
    expect(s.glossary).toEqual([{ source: 'Mason', target: '메이슨' }]);
    expect(s.subtitleRules).toEqual({ perLine: 15, maxLines: 2, cps: 10 });
  });

  it('Also reads another episode\'s .scenescribe; invalid files give a clear error', () => {
    expect(parseSeries(serializeProject(ep1()), 'G').prompts.work).toBe('작은 항구 마을');
    expect(() => parseSeries('{', 'G')).toThrow(/project settings/);
  });

  it('Adds only chosen items, never deletes existing ones and avoids duplicates', () => {
    const ep2 = createProject('기본 지침 2화');
    ep2.prompts.work = '2화 메모';
    ep2.characters = [{ id: 'x', name: '클라라', kind: 'dialogue', color: '#FFFFFF', bold: false, italic: false, position: 'bottom', effect: 'none' }];
    ep2.recognitionHints = 'oakfield, Westbrook';
    const s = parseSeries(serializeSeries(ep1(), ''), 'G');
    const r = applySeries(ep2, s, ['prompts', 'characters', 'glossary', 'hints']);
    expect(r.project.prompts.work).toBe('2화 메모\n\n작은 항구 마을');
    expect(r.project.prompts.general).toBe('기본 지침 2화');
    expect(r.characters).toBe(0);
    expect(r.terms).toBe(1);
    expect(r.project.recognitionHints).toBe('oakfield, Westbrook, Mason');
    expect(r.project.subtitleRules).toBeNull();
    expect(applySeries(ep2, s, ['rules', 'general']).project).toMatchObject({ subtitleRules: { perLine: 15 }, prompts: { general: '기본 지침 1화' } });
  });
});
