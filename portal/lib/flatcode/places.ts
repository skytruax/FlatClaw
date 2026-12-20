type Release = () => void;
type Pool = { active: number; queue: Set<() => void> };
const pools = new Map<string, Pool>();

// Keep the queue short and bounded. HTTP status must still be available for
// busy responses, so we cannot start an SSE response while waiting here.
export async function takePlace(endpoint: string, upstream: string, places: number, signal: AbortSignal): Promise<Release | null> {
  signal.throwIfAborted();
  if (places < 1) return null;
  const key = JSON.stringify([endpoint, upstream]);
  const pool = pools.get(key) ?? { active: 0, queue: new Set<() => void>() };
  pools.set(key, pool);

  function release() {
    pool.active--;
    pool.queue.values().next().value?.();
    if (!pool.active && !pool.queue.size) pools.delete(key);
  }

  if (pool.active < places) {
    pool.active++;
    return release;
  }
  if (pool.queue.size >= 8) return null;
  return new Promise((resolve) => {
    function finish(acquired: boolean) {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      pool.queue.delete(wake);
      if (acquired) pool.active++;
      resolve(acquired ? release : null);
    }
    const cancel = () => finish(false);
    const wake = () => { if (pool.active < places) finish(true); };
    const timer = setTimeout(cancel, 2000);
    signal.addEventListener("abort", cancel, { once: true });
    pool.queue.add(wake);
  });
}
