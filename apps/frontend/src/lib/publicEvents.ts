import { z } from 'zod';
import { parsePublicList, readPublicItems } from './publicRead.ts';

const eventSchema = z.object({
  id: z.string().refine((value) => value.trim().length > 0),
  title: z.string(),
  starts_at: z.string().refine((value) => Number.isFinite(Date.parse(value))),
  venue: z.string(),
  poster_url: z.string().nullish(),
});
const eventsSchema = z.array(eventSchema);
export type PublicCommunityEvent = z.infer<typeof eventSchema>;
const invalidMessage = 'Unexpected community events response.';

export async function loadPublicEvents(
  apiUrl: string,
  callerSignal: AbortSignal,
  timeoutMs = 60_000,
): Promise<PublicCommunityEvent[]> {
  const items = await readPublicItems(`${apiUrl.replace(/\/$/, '')}/api/events`, callerSignal, {
    timeoutMs,
    errorMessage: 'Could not load upcoming events.',
    invalidMessage,
  });
  return parsePublicList(items, eventsSchema, invalidMessage);
}
