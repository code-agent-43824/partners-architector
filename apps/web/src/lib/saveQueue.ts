import { useCallback, useSyncExternalStore } from 'react';

import { ApiError } from '../api/client';

export type SavePhase = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

export interface SaveState {
  phase: SavePhase;
  error?: unknown;
}

interface Entry<B> {
  /** Edits not sent yet. */
  pending: Partial<B> | null;
  /** The body of the request under way. */
  inFlight: Partial<B> | null;
  /** The debounce has elapsed (or a flush was asked for): send `pending` now. */
  due: boolean;
  failures: number;
  timer?: ReturnType<typeof setTimeout>;
  running: Promise<boolean> | null;
  state: SaveState;
}

const IDLE: SaveState = { phase: 'idle' };
const RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 30_000];

/** Worth repeating as is: no connection, rate limit, or a server-side failure. */
function isTransient(error: unknown): boolean {
  if (error instanceof ApiError) {
    return error.status === 429 || error.status >= 500;
  }
  return error instanceof TypeError;
}

/**
 * Autosave of independently saved items (scenario blocks, questionnaire
 * answers). It lives outside the components that edit them and guarantees:
 * - one request per item at a time, so a slow save can never overwrite the
 *   edit made after it;
 * - an edit is kept until the server has accepted it — through failures, which
 *   are retried, and through navigation, after which {@link draft} returns it.
 */
export class SaveQueue<B extends object> {
  private readonly entries = new Map<string, Entry<B>>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly send: (id: string, body: Partial<B>) => Promise<void>,
    private readonly debounceMs: number,
  ) {}

  /** Records an edit; it is sent once edits pause for `delayMs`. */
  edit(id: string, patch: Partial<B>, delayMs = this.debounceMs): void {
    const entry = this.entry(id);
    entry.pending = { ...entry.pending, ...patch };
    entry.due = false;
    entry.failures = 0;
    this.schedule(id, entry, delayMs);
    this.setState(entry, { phase: entry.inFlight ? 'saving' : 'pending' });
  }

  /** What the server has not confirmed yet, to lay over its last known state. */
  draft(id: string): Partial<B> | undefined {
    const entry = this.entries.get(id);
    return entry && (entry.inFlight || entry.pending)
      ? { ...entry.inFlight, ...entry.pending }
      : undefined;
  }

  /** Sends everything outstanding for an item now; false if that failed. */
  async flush(id: string): Promise<boolean> {
    const entry = this.entries.get(id);
    while (entry && (entry.pending || entry.inFlight)) {
      entry.due = true;
      if (!(await this.run(id, entry))) {
        return false;
      }
    }
    return true;
  }

  /**
   * Runs a request about an item's content (its status, a confirmation, a
   * version) once that content is saved, and holds later edits back until it
   * ends, so it cannot apply to a text it was not meant for. False: the content
   * could not be saved and the request was not made.
   */
  async afterSaving(id: string, request: () => Promise<unknown>): Promise<boolean> {
    if (!(await this.flush(id))) {
      return false;
    }
    const entry = this.entry(id);
    await this.occupy(
      id,
      entry,
      request().then(
        () => true,
        () => true, // reported by the request's own owner
      ),
    );
    return true;
  }

  async flushAll(): Promise<boolean> {
    const results = await Promise.all([...this.entries.keys()].map((id) => this.flush(id)));
    return results.every(Boolean);
  }

  hasUnsaved(): boolean {
    return [...this.entries.values()].some((entry) => entry.pending ?? entry.inFlight);
  }

  /** Forgets what is unsaved: in one item, or in all for a user who is leaving. */
  discard(id?: string): void {
    for (const [key, entry] of [...this.entries]) {
      if (id === undefined || id === key) {
        clearTimeout(entry.timer);
        this.entries.delete(key);
      }
    }
    this.notify();
  }

  /** The connection is back: do not wait for the next scheduled retry. */
  retryFailed(): void {
    for (const [id, entry] of this.entries) {
      if (entry.state.phase === 'error' && isTransient(entry.state.error)) {
        void this.flush(id);
      }
    }
  }

  state(id: string): SaveState {
    return this.entries.get(id)?.state ?? IDLE;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private entry(id: string): Entry<B> {
    let entry = this.entries.get(id);
    if (!entry) {
      entry = {
        pending: null,
        inFlight: null,
        due: false,
        failures: 0,
        running: null,
        state: IDLE,
      };
      this.entries.set(id, entry);
    }
    return entry;
  }

  private schedule(id: string, entry: Entry<B>, delayMs: number): void {
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      entry.due = true;
      void this.run(id, entry);
    }, delayMs);
  }

  private run(id: string, entry: Entry<B>): Promise<boolean> {
    return entry.running ?? this.occupy(id, entry, this.drain(id, entry));
  }

  /** Marks the item busy until `work` ends, then sends what came due meanwhile. */
  private occupy(id: string, entry: Entry<B>, work: Promise<boolean>): Promise<boolean> {
    const running = work.finally(() => {
      entry.running = null;
      if (entry.pending && entry.due) {
        void this.run(id, entry);
      }
    });
    entry.running = running;
    return running;
  }

  private async drain(id: string, entry: Entry<B>): Promise<boolean> {
    while (entry.pending && entry.due) {
      clearTimeout(entry.timer);
      const body = entry.pending;
      entry.inFlight = body;
      entry.pending = null;
      entry.due = false;
      this.setState(entry, { phase: 'saving' });
      try {
        await this.send(id, body);
      } catch (error) {
        if (this.entries.get(id) !== entry) {
          return false; // discarded while the request was under way
        }
        // Newer edits win over the ones that failed to go through.
        entry.pending = { ...body, ...(entry.pending as Partial<B> | null) };
        entry.inFlight = null;
        if (isTransient(error)) {
          const last = RETRY_DELAYS_MS.length - 1;
          this.schedule(id, entry, RETRY_DELAYS_MS[Math.min(entry.failures, last)] ?? 30_000);
          entry.failures += 1;
        }
        this.setState(entry, { phase: 'error', error });
        return false;
      }
      entry.inFlight = null;
      entry.failures = 0;
      this.setState(entry, { phase: entry.pending ? 'pending' : 'saved' });
    }
    return true;
  }

  private setState(entry: Entry<B>, state: SaveState): void {
    entry.state = state;
    this.notify();
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

/**
 * Ties a queue to the browser tab: retry as soon as the network is back, and
 * have the browser ask before closing the tab while something is unsaved.
 */
export function attachToWindow(queue: SaveQueue<object>): void {
  window.addEventListener('online', () => queue.retryFailed());
  window.addEventListener('beforeunload', (event) => {
    if (queue.hasUnsaved()) {
      event.preventDefault();
    }
  });
}

/** The live save state of one item. */
export function useSaveState<B extends object>(queue: SaveQueue<B>, id: string): SaveState {
  return useSyncExternalStore(
    queue.subscribe,
    useCallback(() => queue.state(id), [queue, id]),
  );
}
