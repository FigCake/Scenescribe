import { describe, expect, it } from 'vitest';
import { ask, get, notify, setErrorSink } from './store';

describe('Notices during batch work', () => {
  it('Only task notices (notify) go to notes; dialogs the user opened (ask) still show', async () => {
    const notes: string[] = [];
    setErrorSink((t) => notes.push(t));
    await expect(notify('Transcription failed', 'Error')).resolves.toBe('ok');
    expect(notes).toEqual(['Transcription failed']);
    const p = ask({ title: 'Final Prompt Preview', message: '', buttons: [{ label: 'Close', value: 'ok' }], cancelValue: 'ok' });
    expect(get().dialog?.title).toBe('Final Prompt Preview');
    get().dialog!.resolve('ok');
    await expect(p).resolves.toBe('ok');
    setErrorSink(null);
  });
});
