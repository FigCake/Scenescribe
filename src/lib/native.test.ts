import { expect, it } from 'vitest';
import { inOrder } from './native';

it('Writes to the same file run in call order, and a failed one does not stop the next', async () => {
  const log: string[] = [];
  const slow = (name: string, ms: number, fail = false) => () =>
    new Promise<void>((ok, bad) =>
      setTimeout(() => {
        log.push(name);
        if (fail) bad(new Error(name));
        else ok();
      }, ms),
    );
  const a = inOrder('f', slow('a', 30, true));
  const b = inOrder('f', slow('b', 1));
  const other = inOrder('g', slow('other', 5));
  await expect(a).rejects.toThrow('a');
  await b;
  await other;
  expect(log).toEqual(['other', 'a', 'b']);
});
