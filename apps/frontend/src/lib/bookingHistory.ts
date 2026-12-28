import { z } from 'zod';

const dateString = z.string().refine((value) => Number.isFinite(Date.parse(value)));
const bookingHistoryItem = z.object({
  id: z.string().refine((value) => value.trim().length > 0),
  starts_at: dateString,
  ends_at: dateString,
  status: z.enum(['pending', 'approved', 'declined', 'cancelled']),
  resource: z.object({ name: z.string() }).nullish(),
}).refine((booking) => Date.parse(booking.ends_at) > Date.parse(booking.starts_at));

const bookingHistoryResponse = z.object({
  items: z.array(bookingHistoryItem),
  page: z.number().int().positive().safe(),
  page_size: z.number().int().positive().safe(),
  total: z.number().int().nonnegative().safe(),
  has_more: z.boolean(),
});

export type BookingHistoryItem = z.infer<typeof bookingHistoryItem>;

export function parseBookingHistory(value: unknown, page: number, pageSize: number) {
  const result = bookingHistoryResponse.safeParse(value);
  if (!result.success || result.data.page !== page || result.data.page_size !== pageSize ||
      result.data.items.length > pageSize ||
      new Set(result.data.items.map((booking) => booking.id)).size !== result.data.items.length) {
    throw new Error('The booking service returned an incomplete response.');
  }
  return result.data;
}
