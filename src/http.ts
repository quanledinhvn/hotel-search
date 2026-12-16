import type { NextFunction, Request, Response } from 'express';

/** Lets Express 4 pass errors of async handlers to the error middleware. */
export function handle(fn: (req: Request, res: Response) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch(next);
  };
}
