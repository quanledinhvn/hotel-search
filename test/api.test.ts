import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import type { Server } from 'node:http';
import { app } from '../src/app';
import { pool } from '../src/db';

assert.ok(
  process.env.TEST_DATABASE_URL && process.env.DATABASE_URL === process.env.TEST_DATABASE_URL,
  'Run API tests through docker-compose.test.yml with DATABASE_URL set to TEST_DATABASE_URL',
);

let server: Server | undefined;
let baseUrl: string;

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  try {
    const listeningServer = server;
    if (listeningServer?.listening) {
      await new Promise<void>((resolve, reject) => {
        listeningServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  } finally {
    await pool.end();
  }
});

function searchHotels(query: Record<string, string> = {}) {
  const params = new URLSearchParams({
    cityId: '1',
    checkIn: '2027-05-10',
    checkOut: '2027-05-12',
    adults: '2',
    ...query,
  });
  return fetch(`${baseUrl}/hotels/search?${params}`);
}

describe('GET /hotels/search', () => {
  test('finds Hôtel des Arts in Paris with a large page size', async () => {
    const response = await searchHotels({ pageSize: '1000' });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.ok(body.results.some((r: { hotelId: number }) => r.hotelId === 1));
  });

  test('rejects checkout on or before check-in', async () => {
    for (const checkOut of ['2027-05-10', '2027-05-09']) {
      const response = await searchHotels({ checkOut });
      assert.equal(response.status, 400);
    }
  });
});

describe('POST /bookings', () => {
  const checkIn = '2027-03-30';
  const checkOut = '2027-04-02';
  let roomId: number | undefined;

  function book(stay = { checkIn, checkOut }) {
    return fetch(`${baseUrl}/bookings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ roomId, adults: 2, ...stay }),
    });
  }

  beforeEach(async () => {
    const { rows: [room] } = await pool.query<{ id: number }>(
      `INSERT INTO rooms (hotel_id, name, max_adults, max_children, max_occupancy)
       VALUES (3, 'Test Deluxe King', 2, 1, 3)
       RETURNING id`,
    );
    roomId = room.id;

    await pool.query(
      `INSERT INTO rate_periods (room_id, start_date, end_date, price_per_night)
       VALUES ($1, '2027-01-01', '2027-03-31', 100),
              ($1, '2027-04-01', '2027-06-30', 140)`,
      [roomId],
    );
    await pool.query(
      `INSERT INTO inventory (room_id, date, allotment)
       SELECT $1, night::date, 1
       FROM generate_series($2::date, $3::date - 1, interval '1 day') AS nights(night)`,
      [roomId, checkIn, checkOut],
    );
  });

  afterEach(async () => {
    if (roomId === undefined) return;

    await pool.query('DELETE FROM bookings WHERE room_id = $1', [roomId]);
    await pool.query('DELETE FROM inventory WHERE room_id = $1', [roomId]);
    await pool.query('DELETE FROM rate_periods WHERE room_id = $1', [roomId]);
    await pool.query('DELETE FROM rooms WHERE id = $1', [roomId]);
    roomId = undefined;
  });

  test('books a stay across two rate periods for €340 without checkout inventory', async () => {
    const response = await book();
    assert.equal(response.status, 201);
    const booking = await response.json();
    assert.equal(booking.room_id, roomId);
    assert.equal(booking.total_price, '340.00');
    assert.equal(booking.currency, 'EUR');
  });

  test('rejects checkout on or before check-in', async () => {
    for (const invalidCheckout of [checkIn, '2027-03-29']) {
      const response = await book({ checkIn, checkOut: invalidCheckout });
      assert.equal(response.status, 400);
    }
  });
});
