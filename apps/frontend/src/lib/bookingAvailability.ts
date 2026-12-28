import { z } from 'zod';

const dateString = z.string().refine((value) => Number.isFinite(Date.parse(value)));
const responseSchema = z.object({
  resource_id: z.string(),
  start: dateString,
  end: dateString,
  bookings: z.array(z.object({
    id: z.string().refine((value) => value.trim().length > 0),
    starts_at: dateString,
    ends_at: dateString,
    status: z.enum(['pending', 'approved']),
  })),
});

/** A conflict must come from a valid response for this exact resource and time range. */
export function parseBookingAvailability(value: unknown, resourceId: string, start: string, end: string): boolean {
  const result = responseSchema.safeParse(value);
  const from = Date.parse(start);
  const to = Date.parse(end);
  if (!result.success || !Number.isFinite(from) || !Number.isFinite(to) || to <= from ||
      result.data.resource_id !== resourceId || Date.parse(result.data.start) !== from ||
      Date.parse(result.data.end) !== to ||
      new Set(result.data.bookings.map((booking) => booking.id)).size !== result.data.bookings.length ||
      result.data.bookings.some((booking) => {
        const begins = Date.parse(booking.starts_at);
        const ends = Date.parse(booking.ends_at);
        return ends <= begins || begins >= to || ends <= from;
      })) {
    throw new Error('The availability service returned an incomplete response.');
  }
  return result.data.bookings.length > 0;
}
