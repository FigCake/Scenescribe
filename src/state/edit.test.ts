import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject } from '../lib/project';
import { set, get } from './store';
import { editCues, editProject, redo, resetHistory, undo } from './edit';
import { addCharacter, removeCharacter, setSpeaker } from './characters';

describe('Undo (subtitles, characters, glossary, prompts)', () => {
  beforeEach(() => {
    const p = createProject('G');
    p.cues = [{ id: 'a', start: 0, end: 1000, text: 'x', tr: '' }];
    set({ project: p, selectedCue: 0 });
    resetHistory();
    vi.useRealTimers();
  });

  it('Continuous typing is one step; after 2 seconds or in another cell it is a new step', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    for (const t of ['장', '장르', '장르:']) editProject('지시문 고치기', (p) => ({ ...p, prompts: { ...p.prompts, work: t } }), 'prompt:work');
    vi.setSystemTime(1_005_000);
    editProject('지시문 고치기', (p) => ({ ...p, prompts: { ...p.prompts, work: '장르: 드라마' } }), 'prompt:work');
    editProject('지시문 고치기', (p) => ({ ...p, prompts: { ...p.prompts, notes: '주의' } }), 'prompt:notes');
    expect(get().historySize[0]).toBe(3);
    undo();
    expect(get().project.prompts.notes).toBe('');
    undo();
    expect(get().project.prompts.work).toBe('장르:');
    undo();
    expect(get().project.prompts.work).toBe('');
    redo();
    expect(get().project.prompts.work).toBe('장르:');
  });

  it('Deleting a character clears its speaker lines, and undo brings both back', () => {
    const id = addCharacter('앨리스');
    setSpeaker(0, id);
    removeCharacter(id);
    expect(get().project.characters).toHaveLength(0);
    expect(get().project.cues[0].speaker).toBeUndefined();
    undo();
    expect(get().project.characters.map((c) => c.name)).toEqual(['앨리스']);
    expect(get().project.cues[0].speaker).toBe(id);
  });

  it('Subtitle and glossary edits mixed in one history undo in order', () => {
    editProject('용어집 고치기', (p) => ({ ...p, glossary: [{ source: 'Mason', target: '메이슨' }] }));
    editCues('원문 고치기', (cues) => cues.map((c) => ({ ...c, text: 'y' })));
    undo();
    expect(get().project.cues[0].text).toBe('x');
    expect(get().project.glossary).toHaveLength(1);
    undo();
    expect(get().project.glossary).toHaveLength(0);
  });

  it('Undoing name spelling also restores recognition hints and name suggestions', () => {
    set({ project: { ...createProject(''), recognitionHints: 'Marco', spellingSuggestions: [{ from: 'Jon', to: 'John' }] } });
    resetHistory();
    editProject('이름 표기 맞추기', (p) => ({ ...p, recognitionHints: 'Marco, John', spellingSuggestions: [] }));
    undo();
    expect(get().project.recognitionHints).toBe('Marco');
    expect(get().project.spellingSuggestions).toEqual([{ from: 'Jon', to: 'John' }]);
  });
  it('Changes to translation settings, line types and series rules also undo', () => {
    const p0 = get().project;
    editProject('Translation style', (p) => ({ ...p, targetLanguage: 'ja', translationStyle: p.translationStyle === 'faithful' ? 'readable' : 'faithful', subtitleRules: null }));
    editProject('Change line types', (p) => ({ ...p, lineTypes: { ...p.lineTypes, autoLyrics: !p.lineTypes.autoLyrics } }));
    editProject('Series settings', (p) => ({ ...p, autoApplyRules: !p.autoApplyRules, registerNotes: ['A ↔ B: 반말'] }));
    undo();
    expect(get().project.autoApplyRules).toBe(p0.autoApplyRules);
    expect(get().project.registerNotes).toEqual(p0.registerNotes);
    undo();
    expect(get().project.lineTypes.autoLyrics).toBe(p0.lineTypes.autoLyrics);
    undo();
    expect(get().project.targetLanguage).toBe(p0.targetLanguage);
    expect(get().project.translationStyle).toBe(p0.translationStyle);
    redo();
    expect(get().project.targetLanguage).toBe('ja');
  });
});
