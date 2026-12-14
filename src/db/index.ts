import fs from 'node:fs';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.ts';

const { Pool } = pg;

export function resolvePgSslConfig(
  env: NodeJS.ProcessEnv = process.env
): false | { rejectUnauthorized: boolean; ca?: string } {
  const host = env.SQL_HOST || '127.0.0.1';
  const useSsl =
    env.SQL_SSL === 'true' ||
    (env.SQL_SSL !== 'false' &&
      host !== '127.0.0.1' &&
      host !== 'localhost' &&
      !host.startsWith('/cloudsql/'));

  if (!useSsl) return false;

  const rawInlineCa = (env.SQL_CA_CERT || env.SQL_SSL_CA || '').trim();
  let ca: string | undefined;
  if (rawInlineCa) {
    ca = rawInlineCa.replace(/\\n/g, '\n');
  } else if ((env.SQL_CA_CERT_PATH || '').trim()) {
    ca = fs.readFileSync(env.SQL_CA_CERT_PATH!.trim(), 'utf8');
  }

  if (ca) {
    return { rejectUnauthorized: true, ca };
  }

  if (
    env.SQL_SSL_REJECT_UNAUTHORIZED === 'true' ||
    Boolean((env.NODE_EXTRA_CA_CERTS || '').trim())
  ) {
    return { rejectUnauthorized: true };
  }

  return { rejectUnauthorized: false };
}

const host = process.env.SQL_HOST || '127.0.0.1';
const sslConfig = resolvePgSslConfig(process.env);
if (sslConfig && !sslConfig.rejectUnauthorized) {
  console.warn(
    '[PostgreSQL SSL] SQL_CA_CERT / SQL_CA_CERT_PATH is not configured; falling back to rejectUnauthorized: false. Configure the Supabase root CA to enforce strict certificate verification.'
  );
}

// Mandatory Object Method for Cloud SQL / PostgreSQL (lazy pool, zero startup probe)
const pool = new Pool({
  host,
  port: Number(process.env.SQL_PORT) || 5432,
  user: process.env.SQL_USER || 'postgres',
  password: process.env.SQL_PASSWORD || '',
  database: process.env.SQL_DB_NAME || 'postgres',
  ssl: sslConfig,
  max: Number(process.env.SQL_POOL_MAX) || 10,
  idleTimeoutMillis: 15000,
  connectionTimeoutMillis: 10000,
});

pool.on('error', (err) => {
  console.error('[PostgreSQL Pool Error]', err.message);
});

export const db = drizzle(pool, { schema });
export { pool };

export interface SchemaCapabilities {
  hasGroupIdColumn: boolean;
  hasProjectReportColumn: boolean;
  hasCommunityCreditTable: boolean;
  hasCommunityRecordingsTable: boolean;
  hasMeetingSummariesTable: boolean;
}

let capabilitiesPromise: Promise<SchemaCapabilities> | null = null;

export function resetSchemaCapabilitiesCache(): void {
  capabilitiesPromise = null;
}

export function getSchemaCapabilities(): Promise<SchemaCapabilities> {
  if (!capabilitiesPromise) {
    capabilitiesPromise = (async () => {
      try {
        const res = await pool.query<{ table_name: string; column_name: string }>(
          `SELECT table_name, column_name
           FROM information_schema.columns
           WHERE table_schema = 'public'
             AND (
               (table_name = 'sessions' AND column_name = 'group_id')
               OR (table_name = 'projects' AND column_name = 'ai_verification_report')
               OR (table_name = 'community_credit_events' AND column_name = 'id')
               OR (table_name = 'community_recordings' AND column_name = 'id')
               OR (table_name = 'meeting_summaries' AND column_name = 'room_id')
             )`
        );
        const rows = res.rows;
        return {
          hasGroupIdColumn: rows.some(
            (r) => r.table_name === 'sessions' && r.column_name === 'group_id'
          ),
          hasProjectReportColumn: rows.some(
            (r) =>
              r.table_name === 'projects' &&
              r.column_name === 'ai_verification_report'
          ),
          hasCommunityCreditTable: rows.some(
            (r) => r.table_name === 'community_credit_events'
          ),
          hasCommunityRecordingsTable: rows.some(
            (r) => r.table_name === 'community_recordings'
          ),
          hasMeetingSummariesTable: rows.some(
            (r) => r.table_name === 'meeting_summaries'
          ),
        };
      } catch {
        return {
          hasGroupIdColumn: false,
          hasProjectReportColumn: false,
          hasCommunityCreditTable: false,
          hasCommunityRecordingsTable: false,
          hasMeetingSummariesTable: false,
        };
      }
    })();
  }
  return capabilitiesPromise;
}
