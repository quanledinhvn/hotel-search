import pg from 'pg';

// Keep DATE columns as 'YYYY-MM-DD' strings instead of JS Dates.
pg.types.setTypeParser(pg.types.builtins.DATE, (value: string) => value);

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
