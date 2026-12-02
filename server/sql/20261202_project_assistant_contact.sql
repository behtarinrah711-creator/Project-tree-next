BEGIN;
ALTER TABLE project_assistant_access ADD COLUMN IF NOT EXISTS contact_id text;
INSERT INTO schema_migrations(version) VALUES ('20261202_project_assistant_contact') ON CONFLICT DO NOTHING;
COMMIT;
