import { z } from 'zod';

const dateString = z.string().refine((value) => Number.isFinite(Date.parse(value)));
const relatedProfile = z.object({ full_name: z.string().nullable() }).nullish();
const staffBookingItem = z.object({
  id: z.string().refine((value) => value.trim().length > 0),
  starts_at: dateString,
  ends_at: dateString,
  status: z.enum(['pending', 'approved', 'declined']),
  cellphone: z.string().nullish(),
  resources: z.object({ name: z.string() }).nullish(),
  profiles: relatedProfile,
  reviewer: relatedProfile,
  reviewed_at: dateString.nullish(),
}).refine((booking) => Date.parse(booking.ends_at) > Date.parse(booking.starts_at));

const staffBookingResponse = z.object({
  items: z.array(staffBookingItem),
  page: z.number().int().positive().safe(),
  page_size: z.number().int().positive().safe(),
  total: z.number().int().nonnegative().safe(),
  has_more: z.boolean(),
});

export type StaffBookingItem = z.infer<typeof staffBookingItem>;
export type StaffBookingListKind = 'pending' | 'history';

export function parseStaffBookingList(value: unknown, kind: StaffBookingListKind, page: number, pageSize: number) {
  const result = staffBookingResponse.safeParse(value);
  if (!result.success || result.data.page !== page || result.data.page_size !== pageSize ||
      result.data.items.length > pageSize ||
      new Set(result.data.items.map((item) => item.id)).size !== result.data.items.length ||
      result.data.items.some((item) => kind === 'pending' ? item.status !== 'pending' : item.status === 'pending')) {
    throw new Error('Incomplete booking list response');
  }
  return result.data;
}
