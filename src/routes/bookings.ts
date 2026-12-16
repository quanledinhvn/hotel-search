import { Router } from 'express';
import { pool } from '../db';
import { isIsoDate, nightsBetween } from '../domain/dates';
import { classifyParty, isAgeList } from '../domain/party';
import { priceStay, toRatePeriod, type RateRow } from '../domain/pricing';
import { handle } from '../http';

export const bookingsRouter = Router();

/** POST /bookings { roomId, checkIn, checkOut, adults, childrenAges? } */
bookingsRouter.post(
  '/bookings',
  handle(async (req, res) => {
    const { roomId, checkIn, checkOut, adults, childrenAges = [] } = req.body ?? {};

    if (
      !Number.isInteger(roomId) || !isIsoDate(checkIn) || !isIsoDate(checkOut) ||
      checkIn >= checkOut || !Number.isInteger(adults) || adults < 1
    ) {
      return res.status(400).json({ error: 'roomId, checkIn, checkOut and adults are required' });
    }
    if (!isAgeList(childrenAges)) {
      return res.status(400).json({ error: 'childrenAges must be an array of integer ages from 0 to 200' });
    }
    const party = classifyParty(adults, childrenAges);

    const {
      rows: [room],
    } = await pool.query<{ max_adults: number; max_children: number; max_occupancy: number }>(
      'SELECT max_adults, max_children, max_occupancy FROM rooms WHERE id = $1',
      [roomId],
    );
    if (!room) return res.status(404).json({ error: 'Room not found' });
    if (
      party.adults > room.max_adults ||
      party.children > room.max_children ||
      party.occupancy > room.max_occupancy
    ) {
      return res.status(422).json({ error: 'Too many guests for this room' });
    }

    const { rows: rates } = await pool.query<RateRow>(
      `SELECT start_date, end_date, price_per_night, currency
       FROM rate_periods
       WHERE room_id = $1 AND end_date >= $2::date AND start_date < $3::date`,
      [roomId, checkIn, checkOut],
    );
    const price = priceStay(rates.map(toRatePeriod), checkIn, checkOut, {
      children: party.children,
      maxAdults: room.max_adults,
    });
    if (!price) return res.status(422).json({ error: 'No rate for these dates' });

    const nightCount = nightsBetween(checkIn, checkOut).length;
    const inventoryRange = [roomId, checkIn, checkOut];
    const client = await pool.connect();
    let discardClient = false;

    try {
      await client.query('BEGIN');

      const { rows: inventory } = await client.query<{ allotment: number }>(
        `SELECT allotment
         FROM inventory
         WHERE room_id = $1 AND date >= $2 AND date < $3
         ORDER BY date ASC
         FOR UPDATE`,
        inventoryRange,
      );
      if (inventory.length !== nightCount || inventory.some(({ allotment }) => allotment <= 0)) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Room not available' });
      }

      const { rowCount } = await client.query(
        `UPDATE inventory
         SET allotment = allotment - 1
         WHERE room_id = $1 AND date >= $2 AND date < $3 AND allotment > 0`,
        inventoryRange,
      );
      if (rowCount !== nightCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Room not available' });
      }

      const { rows: [booking] } = await client.query(
        `INSERT INTO bookings (room_id, check_in, check_out, adults, children_ages, total_price, currency)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [roomId, checkIn, checkOut, adults, childrenAges, price.total, price.currency],
      );

      await client.query('COMMIT');
      return res.status(201).json(booking);
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        discardClient = true;
      }
      throw error;
    } finally {
      client.release(discardClient);
    }
  }),
);
