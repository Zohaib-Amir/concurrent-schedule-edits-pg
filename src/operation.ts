import { ConflictException } from '@nestjs/common';
import { sql } from 'kysely';

/** One operation as the API returns it. */
export interface Operation {
  id: number;
  lineId: number;
  start: string;
  end: string;
  version: number;
}

/** Body of PATCH /operations/:id: where to move it, and the version the client last saw. */
export interface MoveInput {
  lineId: number;
  start: string;
  end: string;
  expectedVersion: number;
}

export interface OperationsService {
  move(id: number, input: MoveInput): Promise<Operation>;
}

export const OPERATIONS_SERVICE = Symbol('OPERATIONS_SERVICE');

/**
 * Test seam. Both services await it right before their write, after any reads.
 * It does nothing in the app; tests use it to park a request and force an interleaving.
 */
export type BeforeWrite = () => Promise<void>;
export const BEFORE_WRITE = Symbol('BEFORE_WRITE');

export const columns = [
  'id',
  'line_id',
  'version',
  sql<Date>`lower(during)`.as('start'),
  sql<Date>`upper(during)`.as('end'),
] as const;

export const range = (start: string, end: string) =>
  sql<string>`tstzrange(${start}::timestamptz, ${end}::timestamptz, '[)')`;

export function toOperation(row: {
  id: number;
  line_id: number;
  version: number;
  start: Date;
  end: Date;
}): Operation {
  return {
    id: row.id,
    lineId: row.line_id,
    start: row.start.toISOString(),
    end: row.end.toISOString(),
    version: row.version,
  };
}

export const staleVersion = (current: Operation) =>
  new ConflictException({
    statusCode: 409,
    reason: 'stale_version',
    message: `operation ${current.id} is at version ${current.version}; reload and retry`,
    current,
  });

export const overlap = (conflictingOperation: Operation | undefined) =>
  new ConflictException({
    statusCode: 409,
    reason: 'overlap',
    message: conflictingOperation
      ? `overlaps operation ${conflictingOperation.id} on line ${conflictingOperation.lineId}`
      : 'overlaps another operation on this line',
    conflictingOperation,
  });
