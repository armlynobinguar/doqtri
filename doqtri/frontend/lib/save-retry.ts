/**
 * Retrying a failed note save (DOQ-72): with backoff, and at once when the
 * browser comes back online, so text left unsaved by a network blip is
 * written without the user typing again.
 */

/** The wait before retrying after `failures` failed saves in a row: 1 s, 2 s, 4 s … at most 30 s. */
export const retryDelay = (failures: number) => Math.min(1000 * 2 ** Math.max(failures - 1, 0), 30_000);

/**
 * Whether a failed save is retried without the user asking: never from a
 * read-only copy, and not after a refusal a retry cannot change (a 4xx other
 * than 408 and 429, such as 401 signed out). `status` is absent when the
 * request never got an answer.
 */
export function autoRetries(readOnly: boolean, status?: number): boolean {
  if (readOnly) return false;
  return status === undefined || status < 400 || status >= 500 || status === 408 || status === 429;
}

/**
 * Calls `retry` once: after `retryDelay(failures)`, or on the `online` event
 * if that comes first. Returns the cancel.
 */
export function scheduleRetry(failures: number, retry: () => void, target: EventTarget = window): () => void {
  const cancel = () => {
    clearTimeout(timer);
    target.removeEventListener("online", fire);
  };
  const fire = () => {
    cancel();
    retry();
  };
  const timer = setTimeout(fire, retryDelay(failures));
  target.addEventListener("online", fire);
  return cancel;
}

/**
 * Asks before the page unloads (tab close, reload) while `unsaved()` holds,
 * and never otherwise. Returns the removal.
 */
export function guardUnload(unsaved: () => boolean, target: EventTarget = window): () => void {
  const onBeforeUnload = (e: Event) => {
    if (!unsaved()) return;
    e.preventDefault();
    // Older browsers ask only when returnValue is set.
    (e as BeforeUnloadEvent).returnValue = "";
  };
  target.addEventListener("beforeunload", onBeforeUnload);
  return () => target.removeEventListener("beforeunload", onBeforeUnload);
}
