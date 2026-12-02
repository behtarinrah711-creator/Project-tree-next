BEGIN;

CREATE TABLE IF NOT EXISTS project_assistant_access (
  project_id varchar(128) PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  token_hash char(64) NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS project_assistant_batches (
  project_id varchar(128) NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  request_id varchar(64) NOT NULL,
  body_hash char(64) NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id,request_id)
);

INSERT INTO schema_migrations(version) VALUES ('20261202_project_assistant') ON CONFLICT DO NOTHING;

COMMIT;
