-- Only durable, consistent case or intake links prove the tenant automatically.
-- Never infer a standalone task's owner from today's staff. Soft deletes stay intact.
WITH linked AS (
  SELECT t.id, f.id AS office
  FROM "Task" t
  LEFT JOIN "Case" c ON c.id = t."caseId"
  LEFT JOIN "Intake" i ON i.id = t."intakeId"
  JOIN "Firm" f ON f.id = COALESCE(c."firmId", i."firmId")
  WHERE t."firmId" IS NULL
    AND (t."caseId" IS NULL OR c."firmId" = f.id)
    AND (t."intakeId" IS NULL OR i."firmId" = f.id)
    AND (t."workflowRunId" IS NULL OR EXISTS (
      SELECT 1 FROM "WorkflowRun" w
      WHERE w.id = t."workflowRunId" AND w."firmId" = f.id AND w."caseId" = t."caseId"))
    AND (t."parentId" IS NULL OR EXISTS (
      SELECT 1 FROM "Task" p
      LEFT JOIN "Case" pc ON pc.id = p."caseId"
      LEFT JOIN "Intake" pi ON pi.id = p."intakeId"
      WHERE p.id = t."parentId" AND p.id <> t.id
        AND COALESCE(p."firmId", pc."firmId", pi."firmId") = f.id
        AND (p."caseId" IS NULL OR pc."firmId" = f.id)
        AND (p."intakeId" IS NULL OR pi."firmId" = f.id)))
)
UPDATE "Task" t SET "firmId" = linked.office
FROM linked WHERE t.id = linked.id AND t."firmId" IS NULL;
