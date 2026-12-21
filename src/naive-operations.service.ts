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

/**
 * Read, check in application code, then write. Each check is correct on its
 * own. The bug is the gap: another request can write between this request's
 * checks and its write, and nothing in the database notices.
 */
@Injectable()
export class NaiveOperationsService implements OperationsService {
  constructor(
    @Inject(KYSELY) private readonly db: Kysely<Database>,
    @Inject(BEFORE_WRITE) private readonly beforeWrite: BeforeWrite,
  ) {}

  async move(id: number, input: MoveInput): Promise<Operation> {
    const current = await this.db
      .selectFrom('operations_naive')
      .select(columns)
      .where('id', '=', id)
      .executeTakeFirst();
    if (!current) throw new NotFoundException(`operation ${id} not found`);
    if (current.version !== input.expectedVersion) throw staleVersion(toOperation(current));

    const clash = await this.db
      .selectFrom('operations_naive')
      .select(columns)
      .where('line_id', '=', input.lineId)
      .where('id', '!=', id)
      .where(sql<boolean>`during && ${range(input.start, input.end)}`)
      .executeTakeFirst();
    if (clash) throw overlap(toOperation(clash));

    await this.beforeWrite();

    const row = await this.db
      .updateTable('operations_naive')
      .set({
        line_id: input.lineId,
        during: range(input.start, input.end),
        version: current.version + 1,
      })
      .where('id', '=', id)
      .returning(columns)
      .executeTakeFirstOrThrow();
    return toOperation(row);
  }
}
