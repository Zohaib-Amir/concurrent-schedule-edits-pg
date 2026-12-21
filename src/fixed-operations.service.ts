import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Kysely, sql } from 'kysely';
import { Database, KYSELY } from './db';
import {
  BEFORE_WRITE,
  BeforeWrite,
  columns,
  MoveInput,
  Operation,
  OperationsService,
  overlap,
  range,
  staleVersion,
  toOperation,
} from './operation';

const EXCLUSION_VIOLATION = '23P01';

/**
 * No read-then-check. The single UPDATE carries both rules, so there is no
 * gap for another request to slip into:
 * - `WHERE version = expectedVersion` makes it a compare-and-set. A stale
 *   edit matches zero rows instead of overwriting someone else's change.
 * - The EXCLUDE constraint in migrations/001.sql rejects an overlapping
 *   range with SQLSTATE 23P01, whoever the writer is.
 */
@Injectable()
export class FixedOperationsService implements OperationsService {
  constructor(
    @Inject(KYSELY) private readonly db: Kysely<Database>,
    @Inject(BEFORE_WRITE) private readonly beforeWrite: BeforeWrite,
  ) {}

  async move(id: number, input: MoveInput): Promise<Operation> {
    await this.beforeWrite();

    let row;
    try {
      row = await this.db
        .updateTable('operations')
        .set((eb) => ({
          line_id: input.lineId,
          during: range(input.start, input.end),
          version: eb('version', '+', 1),
        }))
        .where('id', '=', id)
        .where('version', '=', input.expectedVersion)
        .returning(columns)
        .executeTakeFirst();
    } catch (err) {
      if ((err as { code?: string }).code !== EXCLUSION_VIOLATION) throw err;
      throw overlap(await this.findOverlap(id, input));
    }
    if (row) return toOperation(row);

    // Zero rows: the operation is gone, or someone else wrote first.
    const current = await this.db
      .selectFrom('operations')
      .select(columns)
      .where('id', '=', id)
      .executeTakeFirst();
    if (!current) throw new NotFoundException(`operation ${id} not found`);
    throw staleVersion(toOperation(current));
  }

  // Postgres raises 23P01 only against a committed row, so a plain read finds
  // it. It can come back empty if that row moved again in the meantime.
  private async findOverlap(id: number, input: MoveInput): Promise<Operation | undefined> {
    const row = await this.db
      .selectFrom('operations')
      .select(columns)
      .where('line_id', '=', input.lineId)
      .where('id', '!=', id)
      .where(sql<boolean>`during && ${range(input.start, input.end)}`)
      .executeTakeFirst();
    return row && toOperation(row);
  }
}
