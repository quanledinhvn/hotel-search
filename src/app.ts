import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { bookingsRouter } from './routes/bookings';
import { catalogRouter } from './routes/catalog';
import { searchRouter } from './routes/search';

export const app = express();

app.use(express.json());
app.use(express.static(path.join(import.meta.dirname, '..', 'public')));

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

// The search route goes first: /hotels/search would otherwise match /hotels/:id.
app.use(searchRouter);
app.use(catalogRouter);
app.use(bookingsRouter);

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error(err);
  res.status(500).json({ error: 'Internal error' });
});
