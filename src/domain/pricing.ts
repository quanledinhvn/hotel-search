import { CHILD_SURCHARGE_RATE, DAY_MS } from './constants';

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

function toUtcDay(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / DAY_MS;
}

export function priceStay(
  rates: readonly RatePeriod[],
  checkIn: string,
  checkOut: string,
  partyPrice?: { children: number; maxAdults: number },
): Price | null {
  const stayStart = toUtcDay(checkIn);
  const stayEnd = toUtcDay(checkOut);
  if (!(stayStart < stayEnd)) return null;

  const orderedRates = [...rates].sort((a, b) => a.startDate.localeCompare(b.startDate));
  let coveredUntil = stayStart;
  let totalCents = 0;
  let currency: string | undefined;

  for (const rate of orderedRates) {
    const start = Math.max(stayStart, toUtcDay(rate.startDate));
    const end = Math.min(stayEnd, toUtcDay(rate.endDate) + 1);
    if (start >= end) continue;
    if (start !== coveredUntil || (currency !== undefined && currency !== rate.currency)) return null;

    totalCents += (end - start) * Math.round(rate.pricePerNight * 100);
    coveredUntil = end;
    currency = rate.currency;
  }

  if (coveredUntil !== stayEnd || currency === undefined) return null;

  if (partyPrice && partyPrice.children > 0) {
    if (partyPrice.maxAdults <= 0) return null;
    totalCents += Math.round(
      ((totalCents * partyPrice.children) / partyPrice.maxAdults) * CHILD_SURCHARGE_RATE,
    );
  }
  return { total: totalCents / 100, currency };
}
