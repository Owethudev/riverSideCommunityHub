import { readApiResponse } from './api.ts';

// Track the deadline separately from the caller's lifecycle signal. A timeout
// should show a retryable error; an abandoned screen/session should stay silent.
export async function readMemberDashboard<T>(
  url: string,
  accessToken: string,
  callerSignal: AbortSignal,
  timeoutMs = 30_000,
): Promise<T> {
  const request = new AbortController();
  const cancel = () => request.abort();
  if (callerSignal.aborted) cancel();
  else callerSignal.addEventListener('abort', cancel, { once: true });
  const signal = request.signal;
  const timer = setTimeout(cancel, timeoutMs);
  try {
    signal.throwIfAborted();
    const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` }, signal });
    const result = await readApiResponse<T>(response);
    signal.throwIfAborted();
    return result;
  } finally {
    clearTimeout(timer);
    callerSignal.removeEventListener('abort', cancel);
  }
}
