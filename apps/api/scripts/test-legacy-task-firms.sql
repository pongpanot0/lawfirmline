-- Regression fixture for 20261213140000_backfill_task_firm. Runs against TEMP shadow tables only; always rolls back.
-- psql -X -v ON_ERROR_STOP=1 -f apps/api/scripts/test-legacy-task-firms.sql
\set ON_ERROR_STOP 1
BEGIN;
SET LOCAL search_path = pg_temp;
CREATE TEMP TABLE "Firm" (id text PRIMARY KEY);
CREATE TEMP TABLE "Case" (id text PRIMARY KEY, "firmId" text, "deletedAt" timestamp);
CREATE TEMP TABLE "Intake" (id text PRIMARY KEY, "firmId" text);
CREATE TEMP TABLE "WorkflowRun" (id text PRIMARY KEY, "firmId" text, "caseId" text);
CREATE TEMP TABLE "Task" (id text PRIMARY KEY, "firmId" text, "caseId" text, "intakeId" text,
  "parentId" text, "workflowRunId" text, "updatedAt" timestamp NOT NULL DEFAULT '2020-01-01');
INSERT INTO "Firm" VALUES ('f1'), ('f2');
INSERT INTO "Case" VALUES ('c1', 'f1', NULL), ('c2', 'f2', NULL), ('cd', 'f1', '2021-01-01');
INSERT INTO "Intake" VALUES ('i1', 'f1'), ('i2', 'f2');
INSERT INTO "WorkflowRun" VALUES ('w1', 'f1', 'c1'), ('w2', 'f2', 'c1');
-- expected: firmId after migration (NULL = must be refused / left alone)
CREATE TEMP TABLE expected (id text PRIMARY KEY, firm text);
INSERT INTO "Task" (id, "firmId", "caseId", "intakeId", "parentId", "workflowRunId") VALUES
  ('case',        NULL, 'c1', NULL, NULL, NULL),
  ('deletedCase', NULL, 'cd', NULL, NULL, NULL),
  ('intake',      NULL, NULL, 'i1', NULL, NULL),
  ('caseIntake',  NULL, 'c1', 'i1', NULL, NULL),
  ('wfOk',        NULL, 'c1', NULL, NULL, 'w1'),
  ('parentF1',    'f1', NULL, NULL, NULL, NULL),
  ('parentF2',    'f2', NULL, NULL, NULL, NULL),
  ('childSame',   NULL, 'c1', NULL, 'parentF1', NULL),
  ('existing',    'f2', 'c1', NULL, NULL, NULL),
  ('conflict',    NULL, 'c1', 'i2', NULL, NULL),
  ('noCase',      NULL, 'cX', NULL, NULL, NULL),
  ('noIntake',    NULL, NULL, 'iX', NULL, NULL),
  ('wfBadFirm',   NULL, 'c1', NULL, NULL, 'w2'),
  ('wfMissing',   NULL, 'c1', NULL, NULL, 'wX'),
  ('wfOnly',      NULL, NULL, NULL, NULL, 'w1'),
  ('parentX',     NULL, 'c1', NULL, 'parentF2', NULL),
  ('parentOnly',  NULL, NULL, NULL, 'parentF1', NULL),
  ('lone',        NULL, NULL, NULL, NULL, NULL);
INSERT INTO expected VALUES ('case', 'f1'), ('deletedCase', 'f1'), ('intake', 'f1'), ('caseIntake', 'f1'),
  ('wfOk', 'f1'), ('parentF1', 'f1'), ('parentF2', 'f2'), ('childSame', 'f1'), ('existing', 'f2'),
  ('conflict', NULL), ('noCase', NULL), ('noIntake', NULL), ('wfBadFirm', NULL), ('wfMissing', NULL),
  ('wfOnly', NULL), ('parentX', NULL), ('parentOnly', NULL), ('lone', NULL);
CREATE TEMP TABLE s0 AS SELECT id, ctid AS c, "firmId" AS f, to_jsonb(t) - 'firmId' AS j FROM "Task" t;
CREATE TEMP TABLE o0 AS SELECT 'Case' AS t, to_jsonb(x) AS j FROM "Case" x UNION ALL SELECT 'Intake', to_jsonb(x) FROM "Intake" x
  UNION ALL SELECT 'WorkflowRun', to_jsonb(x) FROM "WorkflowRun" x UNION ALL SELECT 'Firm', to_jsonb(x) FROM "Firm" x;
\ir ../prisma/migrations/20261213140000_backfill_task_firm/migration.sql
CREATE TEMP TABLE s1 AS SELECT id, ctid AS c FROM "Task";
\ir ../prisma/migrations/20261213140000_backfill_task_firm/migration.sql
DO $$
DECLARE bad text;
BEGIN
  IF current_setting('search_path') <> 'pg_temp' THEN RAISE EXCEPTION 'migration changed search_path'; END IF;
  SELECT string_agg(coalesce(e.id, t.id), ',') INTO bad FROM expected e FULL JOIN "Task" t USING (id)
    WHERE e.id IS NULL OR t.id IS NULL OR t."firmId" IS DISTINCT FROM e.firm
       OR (to_jsonb(t) - 'firmId') IS DISTINCT FROM (SELECT s0.j FROM s0 WHERE s0.id = t.id);
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'firmId mismatch or other Task column changed: %', bad; END IF;
  SELECT string_agg(s0.id, ',') INTO bad FROM s0 JOIN expected e USING (id) JOIN s1 USING (id)
    WHERE (s0.c <> s1.c) <> (s0.f IS NULL AND e.firm IS NOT NULL);
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'first run touched wrong rows: %', bad; END IF;
  SELECT string_agg(s1.id, ',') INTO bad FROM s1 JOIN "Task" t USING (id) WHERE s1.c <> t.ctid;
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'second run not idempotent, rewrote: %', bad; END IF;
  SELECT string_agg(t, ',') INTO bad FROM (
    (SELECT * FROM o0 EXCEPT ALL (SELECT 'Case', to_jsonb(x) FROM "Case" x UNION ALL SELECT 'Intake', to_jsonb(x) FROM "Intake" x
      UNION ALL SELECT 'WorkflowRun', to_jsonb(x) FROM "WorkflowRun" x UNION ALL SELECT 'Firm', to_jsonb(x) FROM "Firm" x))) d;
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'non-Task tables modified (e.g. soft delete undone): %', bad; END IF;
  RAISE NOTICE 'test-legacy-task-firms: OK';
END $$;
ROLLBACK;
