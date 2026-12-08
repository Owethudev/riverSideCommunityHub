import type { CommunityEvent } from '@riverside/shared';

export async function loadPublicEvents(
  apiUrl: string,
  callerSignal: AbortSignal,
  timeoutMs = 60_000,
): Promise<CommunityEvent[]> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (callerSignal.aborted) cancel();
  else callerSignal.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, timeoutMs);

  try {
    const response = await fetch(`${apiUrl.replace(/\/$/, '')}/api/events`, {
      signal: controller.signal,
    });
    if (!response.ok) throw new Error('Could not load upcoming events.');
    const payload = (await response.json()) as { items?: CommunityEvent[] } | null;
    if (!Array.isArray(payload?.items)) throw new Error('Unexpected community events response.');
    return payload.items;
  } finally {
    clearTimeout(timer);
    callerSignal.removeEventListener('abort', cancel);
  }
}
