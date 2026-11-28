BEGIN;
CREATE TABLE IF NOT EXISTS project_financial_settings (
  project_id varchar(128) PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT project_financial_settings_payload_object CHECK (jsonb_typeof(payload) = 'object')
);
INSERT INTO schema_migrations(version) VALUES ('20261128_project_financial_settings') ON CONFLICT DO NOTHING;
COMMIT;
