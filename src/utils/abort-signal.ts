/** React Native's AbortSignal lacks throwIfAborted; keep cancellation portable. */
export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw signal.reason ?? Object.assign(new Error('Operation cancelled.'), { name: 'AbortError' });
  }
}

/** Bound a caller's entire wait, including retries and a shared auth refresh.
 * Only abort this request's transport. The refresh may have other waiters. */
export async function withRequestDeadline<T>(
  timeoutMs: number,
  run: (signal: AbortSignal) => Promise<T>,
  parent?: AbortSignal,
): Promise<T> {
  throwIfAborted(parent);
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  let cancel: () => void;
  const deadline = new Promise<never>((_, reject) => {
    cancel = () => {
      reject(parent?.reason ?? Object.assign(new Error('Request cancelled.'), { name: 'AbortError' }));
      controller.abort();
    };
    parent?.addEventListener('abort', cancel, { once: true });
    timer = setTimeout(() => {
      reject(Object.assign(new Error('Request timed out. Try again.'), { name: 'TimeoutError' }));
      controller.abort();
    }, timeoutMs);
  });
  try {
    return await Promise.race([run(controller.signal), deadline]);
  } finally {
    clearTimeout(timer!);
    parent?.removeEventListener('abort', cancel!);
  }
}
