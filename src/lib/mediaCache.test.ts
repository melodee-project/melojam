import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearAvatarMemoryCache,
  clearMediaMemoryCache,
  getCachedMedia,
  loadCachedMedia,
  putCachedMedia,
} from "./mediaCache";

describe("mediaCache", () => {
  beforeEach(() => {
    clearMediaMemoryCache();
  });

  it("evicts the least recently used entry at the capacity boundary", () => {
    for (let index = 0; index < 220; index += 1) {
      putCachedMedia(`key-${index}`, `value-${index}`);
    }
    expect(getCachedMedia("key-0")).toBe("value-0");
    putCachedMedia("key-220", "value-220");
    expect(getCachedMedia("key-1")).toBeUndefined();
    expect(getCachedMedia("key-0")).toBe("value-0");
    expect(getCachedMedia("key-220")).toBe("value-220");
  });

  it("deduplicates concurrent loads for the same key", async () => {
    let release: (value: string) => void = () => undefined;
    const loader = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          release = resolve;
        }),
    );
    const first = loadCachedMedia("shared", loader);
    const second = loadCachedMedia("shared", loader);
    expect(loader).toHaveBeenCalledTimes(1);
    release("data:image/jpeg;base64,AAAA");
    await expect(first).resolves.toBe("data:image/jpeg;base64,AAAA");
    await expect(second).resolves.toBe("data:image/jpeg;base64,AAAA");
    expect(getCachedMedia("shared")).toBe("data:image/jpeg;base64,AAAA");
  });

  it("clears both cached entries and in-flight bookkeeping", async () => {
    putCachedMedia("cached", "data");
    expect(getCachedMedia("cached")).toBe("data");
    clearMediaMemoryCache();
    expect(getCachedMedia("cached")).toBeUndefined();
    const loader = vi.fn(async () => "fresh");
    await expect(loadCachedMedia("cached", loader)).resolves.toBe("fresh");
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("clears only avatar entries when the avatar changes", () => {
    putCachedMedia("avatar:1:128", "old-avatar");
    putCachedMedia("release:release-1:256", "cover");
    clearAvatarMemoryCache();
    expect(getCachedMedia("avatar:1:128")).toBeUndefined();
    expect(getCachedMedia("release:release-1:256")).toBe("cover");
  });
});
