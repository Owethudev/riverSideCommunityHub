import type { Resource } from '@riverside/shared';
import { readPublicItems } from './publicRead.ts';

export async function loadPublicResources(
  apiUrl: string,
  callerSignal: AbortSignal,
  accessToken?: string,
  timeoutMs = 60_000,
): Promise<Resource[]> {
  return readPublicItems<Resource>(`${apiUrl.replace(/\/$/, '')}/api/resources`, callerSignal, {
    timeoutMs,
    ...(accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : {}),
    errorMessage: 'Could not load facilities.',
    invalidMessage: 'Unexpected facilities response.',
  });
}
