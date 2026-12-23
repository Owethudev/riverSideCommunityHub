import type { CommunityEvent } from '@riverside/shared';
import { readPublicItems } from './publicRead.ts';

export async function loadPublicEvents(
  apiUrl: string,
  callerSignal: AbortSignal,
  timeoutMs = 60_000,
): Promise<CommunityEvent[]> {
  return readPublicItems<CommunityEvent>(`${apiUrl.replace(/\/$/, '')}/api/events`, callerSignal, {
    timeoutMs,
    errorMessage: 'Could not load upcoming events.',
    invalidMessage: 'Unexpected community events response.',
  });
}
