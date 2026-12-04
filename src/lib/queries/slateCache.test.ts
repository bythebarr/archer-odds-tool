import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cachedSlate, SLATE_CACHE_MAX_ENTRIES, SLATE_TTL_MS } from "./slateCache";

// The cache is module-level, so every test gets fresh keys.
let n = 0;
const key = () => `test-${n++}`;

describe("cachedSlate", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("builds once and shares the result within the TTL", async () => {
    const build = vi.fn(async () => ({ n: 1 }));
    const k = key();
    const a = await cachedSlate(k, build);
    const b = await cachedSlate(k, build);
    expect(build).toHaveBeenCalledTimes(1);
    expect(b).toBe(a);
  });

  it("shares an in-flight build between concurrent callers", async () => {
    let resolve!: (v: number) => void;
    const build = vi.fn(() => new Promise<number>((r) => { resolve = r; }));
    const k = key();
    const p1 = cachedSlate(k, build);
    const p2 = cachedSlate(k, build);
    resolve(7);
    await expect(p1).resolves.toBe(7);
    await expect(p2).resolves.toBe(7);
    expect(build).toHaveBeenCalledTimes(1);
  });

  it("rebuilds after the TTL", async () => {
    const build = vi.fn(async () => 1);
    const k = key();
    await cachedSlate(k, build);
    vi.advanceTimersByTime(SLATE_TTL_MS + 1);
    await cachedSlate(k, build);
    expect(build).toHaveBeenCalledTimes(2);
  });

  it("does not cache a failed build", async () => {
    const build = vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce(42);
    const k = key();
    await expect(cachedSlate(k, build)).rejects.toThrow("boom");
    await expect(cachedSlate(k, build)).resolves.toBe(42);
    expect(build).toHaveBeenCalledTimes(2);
  });

  it("evicts the oldest entry past the cap", async () => {
    const build = vi.fn(async (v: number) => v);
    for (let i = 0; i < SLATE_CACHE_MAX_ENTRIES; i++) {
      await cachedSlate(`cap-${i}`, () => build(i));
    }
    expect(build).toHaveBeenCalledTimes(SLATE_CACHE_MAX_ENTRIES);
    await cachedSlate("cap-new", () => build(99));
    // The first entry is gone, so it builds again.
    await cachedSlate("cap-0", () => build(0));
    expect(build).toHaveBeenCalledTimes(SLATE_CACHE_MAX_ENTRIES + 2);
  });
});
