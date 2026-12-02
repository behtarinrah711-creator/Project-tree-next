BEGIN;
ALTER TABLE project_assistant_access
  ADD COLUMN IF NOT EXISTS enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS duration_days integer NOT NULL DEFAULT 7 CHECK (duration_days BETWEEN 1 AND 365),
  ADD COLUMN IF NOT EXISTS permissions jsonb NOT NULL DEFAULT '{"planning:tree":"create","planning:timeline":"create"}';
INSERT INTO schema_migrations(version) VALUES ('20261202_project_assistant_permissions') ON CONFLICT DO NOTHING;
COMMIT;
