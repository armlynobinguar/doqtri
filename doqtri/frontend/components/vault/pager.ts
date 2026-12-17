/** What one read of a page of the list comes back with. */
export type PageRead<T> = { kind: "ready"; data: T } | { kind: "error"; message: string };

export type PagerState<T> = {
  /** What's on screen: the last page that loaded, kept when a later one fails. */
  data: T | null;
  busy: boolean;
  /** Why the last read failed. Stays up during a retry, so the button pressed doesn't vanish under it. */
  error: string | null;
  /** The page asked for last, which is the one a retry asks for again. */
  page: number;
};

export type Pager<T> = {
  subscribe: (listener: () => void) => () => void;
  getState: () => PagerState<T>;
  goTo: (page: number) => Promise<void>;
  retry: () => Promise<void>;
};

/**
 * A list's paging, apart from React so that it can be tested without a
 * DOM, which the unit tests don't have. Only the newest request counts: an older
 * one answering late is dropped, whichever way it went.
 */
export function createPager<T extends { page: number }>(read: (page: number) => Promise<PageRead<T>>): Pager<T> {
  let state: PagerState<T> = { data: null, busy: true, error: null, page: 1 };
  let latest = 0;
  const listeners = new Set<() => void>();

  function set(next: PagerState<T>) {
    state = next;
    for (const listener of listeners) listener();
  }

  async function goTo(page: number) {
    const request = ++latest;
    set({ ...state, busy: true, page });
    const result = await read(page);
    if (request !== latest) return;
    set(
      result.kind === "ready"
        ? // The page that was read, not the one asked for: past the end, referrals answer with the last.
          { data: result.data, busy: false, error: null, page: result.data.page }
        : { ...state, busy: false, error: result.message },
    );
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getState: () => state,
    goTo,
    retry: () => goTo(state.page),
  };
}
