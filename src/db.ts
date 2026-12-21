import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';

export interface OperationTable {
  id: number;
  line_id: number;
  // tstzrange. Read through lower()/upper(), written through range() in operation.ts.
  during: string;
  version: number;
}

export interface Database {
  lines: { id: number; name: string };
  operations: OperationTable;
  operations_naive: OperationTable;
}

export const KYSELY = Symbol('KYSELY');

export function createDb(connectionString: string): Kysely<Database> {
  return new Kysely<Database>({
    dialect: new PostgresDialect({ pool: new Pool({ connectionString, max: 20 }) }),
  });
}
