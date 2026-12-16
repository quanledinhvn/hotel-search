import { nightsBetween } from './dates';

export interface RatePeriod {
  startDate: string;
  endDate: string; // inclusive
  pricePerNight: number;
  currency: string;
}

export interface RateRow {
  start_date: string;
  end_date: string;
  price_per_night: string;
  currency: string;
}

export function toRatePeriod(row: RateRow): RatePeriod {
  return {
    startDate: row.start_date,
    endDate: row.end_date,
    pricePerNight: parseFloat(row.price_per_night),
    currency: row.currency,
  };
}

export interface Price {
  total: number;
  currency: string;
}

/** Total price of a stay in one room, or null when the room has no rate for it. */
export function priceStay(rates: RatePeriod[], checkIn: string, checkOut: string): Price | null {
  const rate = rates.find((r) => r.startDate <= checkIn && checkIn <= r.endDate);
  if (!rate) return null;

  let total = 0;
  for (const _night of nightsBetween(checkIn, checkOut)) {
    total += rate.pricePerNight;
  }
  return { total, currency: rate.currency };
}
