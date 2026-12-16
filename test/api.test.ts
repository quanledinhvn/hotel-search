import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { Server } from 'node:http';
import { app } from '../src/app';
import { pool } from '../src/db';

let server: Server;
let baseUrl: string;

before(async () => {
  server = app.listen(0);
  await once(server, 'listening');
  baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  server.close();
  await pool.end();
});

test('finds Hôtel des Arts in Paris', async () => {
  const response = await fetch(
    `${baseUrl}/hotels/search?cityId=1&checkIn=2027-05-10&checkOut=2027-05-12&adults=2&pageSize=1000`,
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.ok(body.results.some((r: { hotelId: number }) => r.hotelId === 1));
});

test('books the Deluxe King at Grand Hôtel Opéra', async () => {
  const response = await fetch(`${baseUrl}/bookings`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ roomId: 4, checkIn: '2027-05-10', checkOut: '2027-05-12', adults: 2 }),
  });
  assert.equal(response.status, 201);
});
