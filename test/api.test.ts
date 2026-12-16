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

test('finds Hôtel des Arts in Paris', async () => {
  const response = await fetch(
    `${baseUrl}/hotels/search?cityId=1&checkIn=2027-05-10&checkOut=2027-05-12&adults=2&pageSize=1000`,
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.ok(body.results.some((r: { hotelId: number }) => r.hotelId === 1));
});

describe('POST /bookings', () => {
  const checkIn = '2027-05-10';
  const checkOut = '2027-05-12';
  let roomId: number | undefined;

  beforeEach(async () => {
    const { rows: [room] } = await pool.query<{ id: number }>(
      `INSERT INTO rooms (hotel_id, name, max_adults, max_children, max_occupancy)
       VALUES (3, 'Test Deluxe King', 2, 1, 3)
       RETURNING id`,
    );
    roomId = room.id;

    await pool.query(
      `INSERT INTO rate_periods (room_id, start_date, end_date, price_per_night)
       VALUES ($1, $2, $3, 450)`,
      [roomId, checkIn, checkOut],
    );
    await pool.query(
      `INSERT INTO inventory (room_id, date, allotment)
       SELECT $1, night::date, 1
       FROM generate_series($2::date, $3::date, interval '1 day') AS nights(night)`,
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

  test('books a Deluxe King at Grand Hôtel Opéra', async () => {
    const response = await fetch(`${baseUrl}/bookings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ roomId, checkIn, checkOut, adults: 2 }),
    });

    assert.equal(response.status, 201);
    const booking = await response.json();
    assert.equal(booking.room_id, roomId);
  });
});
