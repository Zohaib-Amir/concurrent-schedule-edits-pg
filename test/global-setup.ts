import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { databaseUrl } from './database-url';

// Applies the migration to a clean set of tables before any test runs.
export default async function globalSetup(): Promise<void> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query('DROP TABLE IF EXISTS operations_naive, operations, lines');
    await client.query(readFileSync(join(__dirname, '..', 'migrations', '001.sql'), 'utf8'));
  } finally {
    await client.end();
  }
}
