import { Router } from 'express';
import { pool } from '../db';
import { handle } from '../http';

export const catalogRouter = Router();

catalogRouter.get(
  '/cities',
  handle(async (_req, res) => {
    const { rows } = await pool.query('SELECT id, name, country_code, timezone FROM cities ORDER BY name');
    res.json(rows);
  }),
);

catalogRouter.get(
  '/hotels/:id',
  handle(async (req, res) => {
    const id = Number(req.params.id);
    const {
      rows: [hotel],
    } = await pool.query(
      `SELECT h.id, h.name, h.stars, c.name AS city, c.timezone
       FROM hotels h JOIN cities c ON c.id = h.city_id
       WHERE h.id = $1`,
      [id],
    );
    if (!hotel) return res.status(404).json({ error: 'Hotel not found' });

    const { rows: rooms } = await pool.query(
      'SELECT id, name, max_adults, max_children, max_occupancy FROM rooms WHERE hotel_id = $1 ORDER BY id',
      [id],
    );
    res.json({ ...hotel, rooms });
  }),
);
