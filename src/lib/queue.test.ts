import { describe, expect, it } from 'vitest';
import { addPaths, freePath, moveItem, numberedPath, pausesAfter, projectFromTemplate, queueSummary, resetFailed, sanitizeQueueItems, sanitizeQueueOptions, type QueueItem } from './queue';
import { createProject } from './project';

describe('Batch queue', () => {
  it('Keeps only the settings from the template project', () => {
    const t = {
      ...createProject('지침'),
      media: { path: 'C:/a.mkv', kind: 'video' as const },
      detectedLanguage: 'en',
      usage: [{ id: 'r', at: '2026-11-16T00:00:00Z', kind: 'translate' as const, provider: 'gemini', model: 'm', requests: 1, input: 1, cacheRead: 0, cacheWrite: 0, output: 1, thinking: 0, webSearches: 0, lines: 1, durationMs: 1, outcome: 'done' as const }],
      targetLanguage: 'ja',
      glossary: [{ source: 'A', target: '에이' }],
      cues: [{ id: 'x', start: 0, end: 1000, text: 'hi', tr: '안녕' }],
    };
    const p = projectFromTemplate(t);
    expect(p.media.path).toBeNull();
    expect(p.cues).toEqual([]);
    expect(p.detectedLanguage).toBeNull();
    expect(p.usage).toEqual([]);
    expect(p.targetLanguage).toBe('ja');
    expect(p.glossary).toEqual(t.glossary);
    expect(p.prompts.general).toBe('지침');
  });

  it('Numbers files with the same name', async () => {
    expect(numberedPath('C:/a/ep 1.scenescribe', 1)).toBe('C:/a/ep 1.scenescribe');
    expect(numberedPath('C:/a/ep 1.scenescribe', 3)).toBe('C:/a/ep 1 (3).scenescribe');
    const have = new Set(['C:/a/x.srt', 'C:/a/x (2).srt']);
    expect(await freePath('C:/a/x.srt', async (p) => have.has(p))).toBe('C:/a/x (3).srt');
    expect(await freePath('C:/a/y.srt', async (p) => have.has(p))).toBe('C:/a/y.srt');
  });

  it('Adding, tidying and summarizing the list', () => {
    let n = 0;
    const id = () => String(++n);
    let items = addPaths([], ['a.mkv', ' b.mkv ', 'a.mkv', ''], id);
    expect(items.map((x) => x.path)).toEqual(['a.mkv', 'b.mkv']);
    items = addPaths(items, ['b.mkv', 'c.mkv'], id);
    expect(items.length).toBe(3);
    const done: QueueItem[] = [{ ...items[0], status: 'done', note: 'x', outputs: ['a.scenescribe'] }, { ...items[1], status: 'fail', note: '오류', outputs: [] }, items[2]];
    expect(queueSummary(done)).toBe('3 files · 1 done · 1 failed · 1 waiting');
    const again = resetFailed(done);
    expect(again[1]).toMatchObject({ status: 'wait', note: '' });
    expect(again[0].status).toBe('done');
  });

  it('Moves only waiting files up and down', () => {
    const items: QueueItem[] = ['a', 'b', 'c'].map((id, i) => ({ id, path: `${id}.mkv`, status: i === 0 ? 'done' : 'wait', note: '', outputs: [] }));
    expect(moveItem(items, 'c', -1).map((x) => x.id)).toEqual(['a', 'c', 'b']);
    expect(moveItem(items, 'b', -1).map((x) => x.id)).toEqual(['b', 'a', 'c']);
    expect(moveItem(items, 'a', 1)).toBe(items);
    expect(moveItem(items, 'c', 1)).toBe(items);
    expect(moveItem(items, 'zz', 1)).toBe(items);
  });

  it('When review pauses the queue', () => {
    expect([0, 1, 2].map((n) => pausesAfter('none', n))).toEqual([false, false, false]);
    expect([0, 1, 2].map((n) => pausesAfter('first', n))).toEqual([true, false, false]);
    expect([0, 1, 2].map((n) => pausesAfter('each', n))).toEqual([true, true, true]);
  });

  it('Reads the saved queue and options', () => {
    expect(sanitizeQueueOptions({ translate: true, review: 'each', exportKind: 'srt' })).toEqual({ translate: true, review: 'each', exportKind: 'srt' });
    expect(sanitizeQueueOptions({ review: 'weird' }).review).toBe('none');
    expect(sanitizeQueueOptions(null)).toEqual({ translate: false, exportKind: null, review: 'none' });
    const items = sanitizeQueueItems([
      { id: '1', path: 'a.mkv', status: 'run', note: 'x', outputs: ['a.scenescribe', 3], projectPath: 'C:/a.scenescribe' },
      { id: '1', path: 'dup.mkv', status: 'wait' },
      { id: '2', path: '', status: 'wait' },
      { id: '3', path: 'b.mkv', status: 'done' },
      'junk',
    ]);
    expect(items).toEqual([
      { id: '1', path: 'a.mkv', status: 'stop', note: 'x', outputs: ['a.scenescribe'], projectPath: 'C:/a.scenescribe' },
      { id: '3', path: 'b.mkv', status: 'done', note: '', outputs: [] },
    ]);
    expect(sanitizeQueueItems('x')).toEqual([]);
    expect(resetFailed(items)[0]).toEqual({ id: '1', path: 'a.mkv', status: 'wait', note: '', outputs: [], projectPath: 'C:/a.scenescribe' });
  });
});
