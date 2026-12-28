import { z } from 'zod';
import { parsePublicList, readPublicItems } from './publicRead.ts';

const resourceSchema = z.object({
  id: z.string().refine((value) => value.trim().length > 0),
  name: z.string(),
  kind: z.enum(['room', 'equipment']),
  description: z.string().nullable(),
  capacity: z.number().int().positive().safe(),
  approval_required: z.boolean(),
});
const resourcesSchema = z.array(resourceSchema);
export type PublicResource = z.infer<typeof resourceSchema>;
const invalidMessage = 'Unexpected facilities response.';

export async function loadPublicResources(
  apiUrl: string,
  callerSignal: AbortSignal,
  accessToken?: string,
  timeoutMs = 60_000,
): Promise<PublicResource[]> {
  const items = await readPublicItems(`${apiUrl.replace(/\/$/, '')}/api/resources`, callerSignal, {
    timeoutMs,
    ...(accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : {}),
    errorMessage: 'Could not load facilities.',
    invalidMessage,
  });
  return parsePublicList(items, resourcesSchema, invalidMessage);
}
