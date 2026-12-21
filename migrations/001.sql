-- Invented sample schema: production lines and the operations scheduled on them.
CREATE EXTENSION IF NOT EXISTS btree_gist; -- lets a GiST index compare plain integers with =

CREATE TABLE lines (
  id   integer PRIMARY KEY,
  name text    NOT NULL
);

CREATE TABLE operations (
  id      integer   PRIMARY KEY,
  line_id integer   NOT NULL REFERENCES lines (id),
  during  tstzrange NOT NULL CHECK (NOT isempty(during)),
  -- Optimistic locking: every write bumps it, and a write only applies if the
  -- row is still at the version the client read (UPDATE ... WHERE version = $n).
  version integer   NOT NULL DEFAULT 1,
  -- No two operations on one line may share any instant. Postgres checks this
  -- for every writer, inside the write, so no check-then-write gap exists.
  CONSTRAINT operations_no_overlap
    EXCLUDE USING gist (line_id WITH =, during WITH &&)
);

-- Used only by the naive service: same columns, no overlap constraint, so the
-- race that service does not guard against can actually land in the table.
CREATE TABLE operations_naive (
  id      integer   PRIMARY KEY,
  line_id integer   NOT NULL REFERENCES lines (id),
  during  tstzrange NOT NULL,
  version integer   NOT NULL DEFAULT 1
);
