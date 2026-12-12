import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { autoRetries, guardUnload, retryDelay, scheduleRetry } from "@/lib/save-retry";

describe("retryDelay", () => {
  it("doubles from 1 s and caps at 30 s", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 20].map(retryDelay)).toEqual([
      1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000,
    ]);
  });
});

describe("autoRetries", () => {
  it("retries blips and server errors, never from a read-only copy", () => {
    for (const status of [undefined, 408, 429, 500, 502, 503]) {
      expect(autoRetries(false, status), String(status)).toBe(true);
      expect(autoRetries(true, status), String(status)).toBe(false);
    }
  });

  it("does not retry a refusal a retry cannot change", () => {
    for (const status of [400, 401, 403, 404, 409, 413, 423]) {
      expect(autoRetries(false, status), String(status)).toBe(false);
    }
  });
});

describe("scheduleRetry", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("retries once after the backoff", () => {
    const retry = vi.fn();
    scheduleRetry(3, retry, new EventTarget());
    vi.advanceTimersByTime(3999);
    expect(retry).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(retry).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("retries at once when the browser comes back online, and not again on the timer", () => {
    const target = new EventTarget();
    const retry = vi.fn();
    scheduleRetry(5, retry, target);
    target.dispatchEvent(new Event("online"));
    expect(retry).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    target.dispatchEvent(new Event("online"));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("does nothing once cancelled", () => {
    const target = new EventTarget();
    const retry = vi.fn();
    scheduleRetry(1, retry, target)();
    target.dispatchEvent(new Event("online"));
    vi.advanceTimersByTime(60_000);
    expect(retry).not.toHaveBeenCalled();
  });
});

describe("guardUnload", () => {
  const unload = (target: EventTarget) => {
    const e = new Event("beforeunload", { cancelable: true });
    target.dispatchEvent(e);
    return e.defaultPrevented;
  };

  it("asks only while the text is unsaved", () => {
    const target = new EventTarget();
    let unsaved = false;
    const remove = guardUnload(() => unsaved, target);
    expect(unload(target)).toBe(false);
    unsaved = true;
    expect(unload(target)).toBe(true);
    remove();
    expect(unload(target)).toBe(false);
  });
});
