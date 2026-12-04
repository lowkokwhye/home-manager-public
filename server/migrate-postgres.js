import { readFile } from 'node:fs/promises';
import { createPostgresDatabase } from './postgres.js';

const baseline = await readFile(new URL('../migrations/postgresql/001_baseline.sql', import.meta.url), 'utf8');
const writeLimits = await readFile(new URL('../migrations/postgresql/002_household_write_limits.sql', import.meta.url), 'utf8');
const script = baseline.replace(/^BEGIN;$/m, '').replace(/^COMMIT;\s*$/m, '');
const db = createPostgresDatabase({ connectionString: process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL, max: 1 });
try {
  await db.withMigrationClient(async client => {
    await client.query('BEGIN');
    try {
      await client.query('SET LOCAL search_path TO public');
      await client.query('SELECT pg_advisory_xact_lock(204550, 1501)');
      const { rows: [{ present }] } = await client.query("SELECT to_regclass('public.schema_migrations') IS NOT NULL AS present");
      if (!present) await client.query(script);
      const { rows } = await client.query('SELECT version FROM public.schema_migrations ORDER BY version');
      if (rows.length !== 7 || rows.at(-1)?.version !== '007_howto_guides') {
        throw new Error('Unrecognized database schema; refusing to apply the staging baseline');
      }
      await client.query(writeLimits);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
  });
  console.log('Home Manager PostgreSQL baseline verified.');
} finally {
  await db.end();
}
