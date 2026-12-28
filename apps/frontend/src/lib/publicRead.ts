import type { z } from 'zod';

// Public GETs can fail before the free backend finishes starting. Retry only
// transport and gateway failures, within the original overall deadline.
const retryDelays = [3_000, 8_000, 15_000] as const;
const retryStatuses = new Set([502, 503, 504]);

function pause(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}

export async function readPublicItems(
  url: string,
  callerSignal: AbortSignal,
  options: {
    timeoutMs: number;
    headers?: HeadersInit;
    errorMessage: string;
    invalidMessage: string;
    delays?: readonly number[];
  },
): Promise<unknown[]> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (callerSignal.aborted) cancel();
  else callerSignal.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, options.timeoutMs);
  const delays = options.delays ?? retryDelays;

  try {
    for (let attempt = 0; ; attempt += 1) {
      controller.signal.throwIfAborted();
      let response: Response;
      const delay = delays[attempt];
      try {
        response = await fetch(url, {
          signal: controller.signal,
          ...(options.headers ? { headers: options.headers } : {}),
        });
      } catch (error) {
        if (controller.signal.aborted || !(error instanceof TypeError) || delay === undefined) throw error;
        await pause(delay, controller.signal);
        continue;
      }
      if (retryStatuses.has(response.status) && delay !== undefined) {
        void response.body?.cancel().catch(() => {});
        await pause(delay, controller.signal);
        continue;
      }
      if (!response.ok) throw new Error(options.errorMessage);
      const payload = (await response.json()) as { items?: unknown[] } | null;
      if (!Array.isArray(payload?.items)) throw new Error(options.invalidMessage);
      return payload.items;
    }
  } finally {
    clearTimeout(timer);
    callerSignal.removeEventListener('abort', cancel);
  }
}

// Validate the fields used by each catalogue before rendering any of its rows.
export function parsePublicList<T extends { id: string }>(
  items: unknown[],
  schema: z.ZodType<T[]>,
  errorMessage: string,
): T[] {
  const result = schema.safeParse(items);
  if (!result.success || new Set(result.data.map((item) => item.id)).size !== result.data.length) {
    throw new Error(errorMessage);
  }
  return result.data;
}
