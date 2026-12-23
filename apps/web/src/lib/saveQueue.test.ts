import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api/client';
import { SaveQueue } from './saveQueue';

interface Body {
  text: string;
  note: string;
}

/** A `send` whose requests finish only when the test says so. */
function manualSend() {
  const requests: { body: Partial<Body>; ok: () => void; fail: (error: unknown) => void }[] = [];
  const send = (_id: string, body: Partial<Body>) =>
    new Promise<void>((resolve, reject) => {
      requests.push({ body, ok: resolve, fail: reject });
    });
  return { requests, send };
}

const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const offline = () => new TypeError('Failed to fetch');

describe('SaveQueue', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  function setup() {
    const { requests, send } = manualSend();
    return { requests, queue: new SaveQueue<Body>(send, 1000) };
  }

  it('sends one merged request after edits pause', async () => {
    const { requests, queue } = setup();
    queue.edit('a', { text: 'x' });
    await tick(900);
    queue.edit('a', { text: 'xy', note: 'n' });
    await tick(900);
    expect(requests).toHaveLength(0);
    await tick(100);
    expect(requests.map((r) => r.body)).toEqual([{ text: 'xy', note: 'n' }]);
    requests[0]?.ok();
    await tick();
    expect(queue.state('a').phase).toBe('saved');
    expect(queue.draft('a')).toBeUndefined();
    expect(queue.hasUnsaved()).toBe(false);
  });

  it('never has two requests for one item under way, so the last edit wins', async () => {
    const { requests, queue } = setup();
    queue.edit('a', { text: 'old' });
    await tick(1000);
    queue.edit('a', { text: 'new' });
    await tick(5000);
    expect(requests).toHaveLength(1);
    expect(queue.draft('a')).toEqual({ text: 'new' });

    requests[0]?.ok();
    await tick();
    expect(requests.map((r) => r.body.text)).toEqual(['old', 'new']);
    expect(queue.state('a').phase).toBe('saving');
  });

  it('keeps a failed edit, retries it and lets newer edits win', async () => {
    const { requests, queue } = setup();
    queue.edit('a', { text: 'first', note: 'n' });
    await tick(1000);
    queue.edit('a', { text: 'second' }, 60_000);
    requests[0]?.fail(offline());
    await tick();
    expect(queue.state('a').phase).toBe('error');
    expect(queue.draft('a')).toEqual({ text: 'second', note: 'n' });
    expect(queue.hasUnsaved()).toBe(true);

    await tick(2000);
    expect(requests[1]?.body).toEqual({ text: 'second', note: 'n' });
    requests[1]?.fail(new ApiError(502, 'Bad gateway'));
    await tick(4999);
    expect(requests).toHaveLength(2);
    await tick(1);
    expect(requests).toHaveLength(3);
  });

  it('does not repeat a rejected edit by itself but keeps it', async () => {
    const { requests, queue } = setup();
    queue.edit('a', { text: 'x' });
    await tick(1000);
    requests[0]?.fail(new ApiError(401, 'Unauthorized'));
    await tick(120_000);
    queue.retryFailed();
    await tick();
    expect(requests).toHaveLength(1);
    expect(queue.draft('a')).toEqual({ text: 'x' });
  });

  it('retries at once when the connection returns', async () => {
    const { requests, queue } = setup();
    queue.edit('a', { text: 'x' });
    await tick(1000);
    requests[0]?.fail(offline());
    await tick();
    queue.retryFailed();
    await tick();
    expect(requests).toHaveLength(2);
  });

  it('flush waits for the request under way and for the edits made since', async () => {
    const { requests, queue } = setup();
    queue.edit('a', { text: 'old' });
    await tick(1000);
    queue.edit('a', { text: 'new' });
    const flushed = queue.flush('a');
    requests[0]?.ok();
    await tick();
    expect(requests.map((r) => r.body.text)).toEqual(['old', 'new']);
    requests[1]?.ok();
    await expect(flushed).resolves.toBe(true);
  });

  it('afterSaving runs a request on saved content and holds later edits until it ends', async () => {
    const { requests, queue } = setup();
    queue.edit('a', { text: 'old' });
    let finish = () => {};
    const request = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const done = queue.afterSaving('a', request);
    expect(request).not.toHaveBeenCalled();
    requests[0]?.ok();
    await tick();
    expect(request).toHaveBeenCalledTimes(1);

    queue.edit('a', { text: 'new' });
    await tick(5000);
    expect(requests).toHaveLength(1);
    finish();
    await expect(done).resolves.toBe(true);
    await tick();
    expect(requests[1]?.body).toEqual({ text: 'new' });
  });

  it('afterSaving drops the request when the content cannot be saved', async () => {
    const { requests, queue } = setup();
    queue.edit('a', { text: 'x' });
    const request = vi.fn(() => Promise.resolve());
    const done = queue.afterSaving('a', request);
    requests[0]?.fail(offline());
    await expect(done).resolves.toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  it('discard forgets edits, including one whose request fails afterwards', async () => {
    const { requests, queue } = setup();
    queue.edit('a', { text: 'x' });
    queue.edit('b', { text: 'y' }, 60_000);
    await tick(1000);
    queue.discard();
    requests[0]?.fail(offline());
    await tick(120_000);
    expect(requests).toHaveLength(1);
    expect(queue.hasUnsaved()).toBe(false);
    expect(queue.draft('b')).toBeUndefined();
  });

  it('discard can forget one item and leave the others', async () => {
    const { queue } = setup();
    queue.edit('a', { text: 'x' });
    queue.edit('b', { text: 'y' });
    queue.discard('a');
    expect(queue.draft('a')).toBeUndefined();
    expect(queue.draft('b')).toEqual({ text: 'y' });
  });

  it('flushAll reports whether everything was accepted', async () => {
    const { requests, queue } = setup();
    queue.edit('a', { text: 'x' });
    queue.edit('b', { text: 'y' });
    const flushed = queue.flushAll();
    requests[0]?.ok();
    requests[1]?.fail(offline());
    await expect(flushed).resolves.toBe(false);
    await expect(new SaveQueue<Body>(vi.fn(), 1000).flushAll()).resolves.toBe(true);
  });
});
