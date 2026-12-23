import { type Design, emptyScene, type Prepared, PreviewQueue } from '../src/core';

const design: Design = { scene: emptyScene('portrait'), style: 'smooth', kind: 'photo', title: '' };
const list = (keys: string) => [...keys].map((key) => ({ key, design: { ...design, title: key } }));
const tick = () => new Promise((r) => setTimeout(r, 5));

function setup(keep?: number) {
  const started: string[] = [];
  const aborted: string[] = [];
  const jobs = new Map<string, { ok: () => void; fail: () => void }>();
  const ready: string[] = [];
  const errors: string[] = [];
  const q = new PreviewQueue(
    (d, signal) =>
      new Promise<Prepared>((resolve, reject) => {
        started.push(d.title);
        signal.addEventListener('abort', () => {
          aborted.push(d.title);
          reject(new Error('stopped'));
        });
        jobs.set(d.title, { ok: () => resolve({} as Prepared), fail: () => reject(new Error('bad')) });
      }),
    { onReady: (k) => ready.push(k), onError: (k) => errors.push(k) },
    keep,
  );
  const finish = async (k: string, how: 'ok' | 'fail' = 'ok') => {
    jobs.get(k)![how]();
    await tick();
  };
  return { q, started, aborted, ready, errors, finish };
}

describe('PreviewQueue', () => {
  test('makes pictures one at a time, in order', async () => {
    const { q, started, ready, finish } = setup();
    q.want(list('cab'));
    await tick();
    expect(started).toEqual(['c']);
    await finish('c');
    await finish('a');
    await finish('b');
    expect(ready).toEqual(['c', 'a', 'b']);
    expect(q.get('b')).not.toBeNull();
  });

  test('a newly selected picture jumps the queue; the stopped one is made later', async () => {
    const { q, started, aborted, finish } = setup();
    q.want(list('abc'));
    await tick();
    q.want(list('cab'));
    await tick();
    expect(aborted).toEqual(['a']);
    await finish('c');
    expect(started).toEqual(['a', 'c', 'a']);
  });

  test('selecting a finished picture, or the one being made, does not restart work', async () => {
    const { q, started, aborted, finish } = setup();
    q.want(list('abc'));
    await tick();
    await finish('a');
    q.want(list('bac'));
    q.want(list('abc'));
    await tick();
    expect(started).toEqual(['a', 'b']);
    expect(aborted).toEqual([]);
  });

  test('a failure is reported and the rest carry on', async () => {
    const { q, started, errors, finish } = setup();
    q.want(list('ab'));
    await tick();
    await finish('a', 'fail');
    expect(errors).toEqual(['a']);
    expect(started).toEqual(['a', 'b']);
  });

  test('stop ends the work and keeps what is finished', async () => {
    const { q, started, aborted, finish } = setup();
    q.want(list('abc'));
    await tick();
    await finish('a');
    q.stop();
    await tick();
    expect(aborted).toEqual(['b']);
    expect(started).toEqual(['a', 'b']);
    expect(q.get('a')).not.toBeNull();
  });

  test('old pictures are dropped past the limit, never wanted ones', async () => {
    const { q, finish } = setup(2);
    q.want(list('a'));
    await tick();
    await finish('a');
    q.want(list('bcd'));
    await tick();
    for (const k of 'bcd') await finish(k);
    expect(q.get('a')).toBeNull();
    for (const k of 'bcd') expect(q.get(k)).not.toBeNull();
  });
});
