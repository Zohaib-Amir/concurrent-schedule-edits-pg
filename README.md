# concurrent-schedule-edits-pg

Two planners move operations on a schedule at once. This repo reproduces the race a read-check-write endpoint lets through, and fixes it in PostgreSQL: a version column for optimistic locking, and an `EXCLUDE USING gist` constraint so operations on one line cannot overlap.

NestJS, Kysely, PostgreSQL, Jest. The schema and sample data are invented; this demonstrates the pattern only.

## Run

```sh
docker compose run --rm test
docker compose down -v
```

This starts Postgres, applies `migrations/001.sql` and runs Jest against `PATCH /operations/:id` over HTTP. No credentials needed.

## What the output shows

A test-only hook (`BEFORE_WRITE`) parks each request between its reads and its write, forcing one order: A reads, B reads, A writes, B writes. No sleeps or retries.

- **naive**: two moves into one free slot both get 200 and the line is double-booked. Two edits of one operation both get 200 and A's edit is silently lost. The tests assert these outcomes.
- **fixed**: same interleaving. B gets 409 with the colliding operation (SQLSTATE 23P01) or with the current row (stale version). Then 20 parallel moves into one slot: one 200, nineteen 409s naming the winner, and a SQL self-join finds no overlapping rows.

Compare `src/naive-operations.service.ts` with `src/fixed-operations.service.ts`.

## Rough edges

- A 409 is half the fix: planners need a UI showing what changed so they can reapply or drop their move.
- Two conflicting writes at the same instant can deadlock on the exclusion check (40P01, not 23P01). Not seen in these tests; it would return 500. Retrying once would fix that.
- Other database errors, such as an unknown `lineId`, return 500.
- A real data model may enforce overlaps elsewhere, or allow some operation types to overlap (add a `WHERE` to the constraint).
