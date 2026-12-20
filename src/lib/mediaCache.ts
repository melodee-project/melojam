type CacheEntry = { key: string; value: string };

const MAX_ENTRIES = 220;
const entries = new Map<string, string>();
const inflight = new Map<string, Promise<string>>();

export function getCachedMedia(key: string): string | undefined {
  const hit = entries.get(key);
  if (hit) {
    entries.delete(key);
    entries.set(key, hit);
  }
  return hit;
}

export function putCachedMedia(key: string, value: string): void {
  if (entries.has(key)) entries.delete(key);
  entries.set(key, value);
  const overflow = entries.size - MAX_ENTRIES;
  if (overflow > 0) {
    const victims = [...entries.keys()].slice(0, overflow);
    for (const victim of victims) entries.delete(victim);
  }
}

export function loadCachedMedia(key: string, loader: () => Promise<string>): Promise<string> {
  const hit = getCachedMedia(key);
  if (hit) return Promise.resolve(hit);
  const pending = inflight.get(key);
  if (pending) return pending;
  const promise = loader()
    .then((value) => {
      putCachedMedia(key, value);
      return value;
    })
    .finally(() => {
      inflight.delete(key);
    });
  inflight.set(key, promise);
  return promise;
}

export function clearMediaMemoryCache(): void {
  entries.clear();
  inflight.clear();
}

export function clearAvatarMemoryCache(): void {
  for (const key of [...entries.keys()]) {
    if (key.startsWith("avatar:")) entries.delete(key);
  }
  for (const key of [...inflight.keys()]) {
    if (key.startsWith("avatar:")) inflight.delete(key);
  }
}

export type { CacheEntry };
