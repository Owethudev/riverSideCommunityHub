import { z } from 'zod';

// Only the fields shown by the dashboard are required. Validate the complete
// list before rendering so broken rows cannot masquerade as an empty feed.
const notificationsSchema = z.object({
  items: z.array(z.object({
    id: z.string().refine((value) => value.trim().length > 0),
    title: z.string(),
    message: z.string(),
  })),
});
export type MemberNotification = z.infer<typeof notificationsSchema>['items'][number];

export function parseMemberNotifications(payload: unknown): MemberNotification[] {
  const result = notificationsSchema.safeParse(payload);
  if (!result.success || new Set(result.data.items.map((item) => item.id)).size !== result.data.items.length) {
    throw new Error('Incomplete notifications response');
  }
  return result.data.items;
}
