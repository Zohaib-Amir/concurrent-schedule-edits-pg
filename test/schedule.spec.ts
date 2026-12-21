import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sql } from 'kysely';
import { AppModule, Implementation } from '../src/app.module';
import { createDb } from '../src/db';
import { BEFORE_WRITE, columns, Operation, range, toOperation } from '../src/operation';
import { databaseUrl } from './database-url';

type Table = 'operations' | 'operations_naive';
type Move = { id: number; lineId: number; start: string; end: string; expectedVersion: number };
type Reply = { status: number; body: any };

// Simulated sample data: two lines, twenty one-hour operations on line 1
// (operation n runs from hour n-1 to hour n), nothing on line 1 after 20:00.
const at = (hour: number) => new Date(Date.UTC(2030, 0, 7, hour)).toISOString();
const FREE_SLOT = { lineId: 1, start: at(21), end: at(22) };

const db = createDb(databaseUrl);
afterAll(() => db.destroy());

// What the BEFORE_WRITE hook does in the current test.
let beforeWrite: () => Promise<void>;

beforeEach(async () => {
  beforeWrite = () => Promise.resolve();
  await sql`TRUNCATE operations, operations_naive, lines`.execute(db);
  await db.insertInto('lines').values([{ id: 1, name: 'line 1' }, { id: 2, name: 'line 2' }]).execute();
  const ops = Array.from({ length: 20 }, (_, i) => ({
    id: i + 1,
    line_id: 1,
    during: range(at(i), at(i + 1)),
    version: 1,
  }));
  await db.insertInto('operations').values(ops).execute();
  await db.insertInto('operations_naive').values(ops).execute();
});

/** Boots the Nest app with one implementation and returns a PATCH client for it. */
function startApp(implementation: Implementation) {
  let app: INestApplication;
  let url = '';
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.forRoot(implementation, databaseUrl)],
    })
      .overrideProvider(BEFORE_WRITE)
      .useValue(() => beforeWrite())
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
  });
  afterAll(() => app.close());

  return async ({ id, ...body }: Move): Promise<Reply> => {
    const res = await fetch(`${url}/operations/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
}

/**
 * Planner A reads, planner B reads, A writes, B writes. Each request parks in
 * the BEFORE_WRITE hook (after its reads) until the test releases it, so the
 * order is the same on every run, with no sleeps or retries.
 */
async function interleave(send: (m: Move) => Promise<Reply>, a: Move, b: Move) {
  let parked!: (release: () => void) => void;
  const nextArrival = () => new Promise<() => void>((resolve) => (parked = resolve));
  beforeWrite = () => new Promise<void>((release) => parked(release));

  let arrival = nextArrival();
  const pendingA = send(a);
  const releaseA = await arrival; // A has read
  arrival = nextArrival();
  const pendingB = send(b);
  const releaseB = await arrival; // B has read; A has not written yet
  releaseA();
  const replyA = await pendingA; // A writes
  releaseB();
  const replyB = await pendingB; // B writes
  return [replyA, replyB];
}

async function overlappingPairs(table: Table) {
  const { rows } = await sql<{ a: number; b: number }>`
    SELECT x.id AS a, y.id AS b
    FROM ${sql.table(table)} x
    JOIN ${sql.table(table)} y
      ON x.line_id = y.line_id AND x.id < y.id AND x.during && y.during`.execute(db);
  return rows;
}

async function stored(table: Table, id: number): Promise<Operation> {
  const row = await db.selectFrom(table).select(columns).where('id', '=', id).executeTakeFirstOrThrow();
  return toOperation(row);
}

describe('naive: read, check in app code, then write', () => {
  const send = startApp('naive');

  it('two planners book the same free slot: both get 200 and the line is double-booked', async () => {
    const [a, b] = await interleave(
      send,
      { id: 1, ...FREE_SLOT, expectedVersion: 1 },
      { id: 2, ...FREE_SLOT, expectedVersion: 1 },
    );

    expect([a.status, b.status]).toEqual([200, 200]);
    expect(await overlappingPairs('operations_naive')).toEqual([{ a: 1, b: 2 }]);
  });

  it('two planners edit the same operation: both get 200 and the first edit is silently lost', async () => {
    const [a, b] = await interleave(
      send,
      { id: 1, lineId: 2, start: at(8), end: at(9), expectedVersion: 1 },
      { id: 1, ...FREE_SLOT, expectedVersion: 1 },
    );

    expect([a.status, b.status]).toEqual([200, 200]);
    // Both were told they produced version 2; only B's move is stored.
    expect([a.body.version, b.body.version]).toEqual([2, 2]);
    expect(await stored('operations_naive', 1)).toEqual(b.body);
    expect(await stored('operations_naive', 1)).not.toEqual(a.body);
  });
});

describe('fixed: version column + EXCLUDE constraint', () => {
  const send = startApp('fixed');

  it('same interleaving, same slot: the second planner gets 409 naming the operation in the way', async () => {
    const [a, b] = await interleave(
      send,
      { id: 1, ...FREE_SLOT, expectedVersion: 1 },
      { id: 2, ...FREE_SLOT, expectedVersion: 1 },
    );

    expect(a.status).toBe(200);
    expect(b).toMatchObject({ status: 409, body: { reason: 'overlap', conflictingOperation: a.body } });
    expect(await overlappingPairs('operations')).toEqual([]);
  });

  it('same interleaving, same operation: the second planner gets 409 with the current row', async () => {
    const [a, b] = await interleave(
      send,
      { id: 1, lineId: 2, start: at(8), end: at(9), expectedVersion: 1 },
      { id: 1, ...FREE_SLOT, expectedVersion: 1 },
    );

    expect(a.status).toBe(200);
    expect(b).toMatchObject({ status: 409, body: { reason: 'stale_version', current: a.body } });
    expect(await stored('operations', 1)).toEqual(a.body);
  });

  it('20 parallel moves into one slot: one 200, nineteen 409s naming the winner, no overlapping rows', async () => {
    const replies = await Promise.all(
      Array.from({ length: 20 }, (_, i) => send({ id: i + 1, ...FREE_SLOT, expectedVersion: 1 })),
    );

    const winners = replies.filter((r) => r.status === 200);
    expect(winners).toHaveLength(1);
    const losers = replies.filter((r) => r.status !== 200);
    expect(losers.map((r) => [r.status, r.body.reason, r.body.conflictingOperation?.id])).toEqual(
      Array(19).fill([409, 'overlap', winners[0].body.id]),
    );
    expect(await overlappingPairs('operations')).toEqual([]);
  });
});
