import type { Resource } from '@riverside/shared';

export async function loadPublicResources(
  apiUrl: string,
  callerSignal: AbortSignal,
  accessToken?: string,
  timeoutMs = 60_000,
): Promise<Resource[]> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (callerSignal.aborted) cancel();
  else callerSignal.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, timeoutMs);

  try {
    const response = await fetch(`${apiUrl.replace(/\/$/, '')}/api/resources`, {
      signal: controller.signal,
      ...(accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : {}),
    });
    if (!response.ok) throw new Error('Could not load facilities.');
    const payload = (await response.json()) as { items?: Resource[] } | null;
    if (!Array.isArray(payload?.items)) throw new Error('Unexpected facilities response.');
    return payload.items;
  } finally {
    clearTimeout(timer);
    callerSignal.removeEventListener('abort', cancel);
  }
}
