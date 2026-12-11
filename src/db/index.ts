import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.ts';

const { Pool } = pg;

const host = process.env.SQL_HOST || '127.0.0.1';
const useSsl =
  process.env.SQL_SSL === 'true' ||
  (process.env.SQL_SSL !== 'false' &&
    host !== '127.0.0.1' &&
    host !== 'localhost' &&
    !host.startsWith('/cloudsql/'));

// Mandatory Object Method for Cloud SQL / PostgreSQL (lazy pool, zero startup probe)
const pool = new Pool({
  host,
  port: Number(process.env.SQL_PORT) || 5432,
  user: process.env.SQL_USER || 'postgres',
  password: process.env.SQL_PASSWORD || '',
  database: process.env.SQL_DB_NAME || 'postgres',
  ssl: useSsl ? { rejectUnauthorized: false } : false,
  max: Number(process.env.SQL_POOL_MAX) || 4,
  idleTimeoutMillis: 15000,
  connectionTimeoutMillis: 10000,
});

pool.on('error', (err) => {
  console.error('[PostgreSQL Pool Error]', err.message);
});

export const db = drizzle(pool, { schema });
export { pool };
