export const platformCredentialSchema = `
CREATE TABLE dsh_phalanx.platform_credentials(
  id text PRIMARY KEY,
  name text NOT NULL CHECK(name=btrim(name) AND char_length(name) BETWEEN 1 AND 80),
  notes text NOT NULL DEFAULT '' CHECK(char_length(notes)<=500),
  revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  secret jsonb NOT NULL,
  suffix text NOT NULL CHECK(char_length(suffix)<=4)
);
CREATE UNIQUE INDEX platform_credentials_name_idx ON dsh_phalanx.platform_credentials(lower(btrim(name)));
CREATE TABLE dsh_phalanx.platform_credential_references(
  credential_id text NOT NULL REFERENCES dsh_phalanx.platform_credentials(id) ON DELETE RESTRICT,
  owner_kind text NOT NULL,
  owner_key text NOT NULL,
  slot_key text NOT NULL,
  PRIMARY KEY(owner_kind,owner_key,slot_key)
);
CREATE INDEX platform_credential_references_credential_idx ON dsh_phalanx.platform_credential_references(credential_id);
CREATE FUNCTION dsh_phalanx.unlink_execution_credentials() RETURNS trigger LANGUAGE plpgsql AS $body$
BEGIN
  DELETE FROM dsh_phalanx.platform_credential_references WHERE owner_kind='skill-execution' AND owner_key=OLD.owner;
  RETURN OLD;
END
$body$;
CREATE TRIGGER unlink_execution_credentials AFTER DELETE ON dsh_phalanx.execution_configurations
  FOR EACH ROW EXECUTE FUNCTION dsh_phalanx.unlink_execution_credentials();
CREATE FUNCTION dsh_phalanx.unlink_plugin_credentials() RETURNS trigger LANGUAGE plpgsql AS $body$
BEGIN
  DELETE FROM dsh_phalanx.platform_credential_references WHERE owner_kind IN ('plugin-upstream','plugin-service') AND owner_key=OLD.package_name;
  RETURN OLD;
END
$body$;
CREATE TRIGGER unlink_plugin_credentials AFTER DELETE ON dsh_phalanx.plugin_library
  FOR EACH ROW EXECUTE FUNCTION dsh_phalanx.unlink_plugin_credentials();
ALTER TABLE dsh_phalanx.platform_search_settings ADD COLUMN credential_id text REFERENCES dsh_phalanx.platform_credentials(id) ON DELETE RESTRICT;
DO $migration$
DECLARE old_check name;
BEGIN
  SELECT conname INTO STRICT old_check FROM pg_constraint
  WHERE conrelid='dsh_phalanx.platform_search_settings'::regclass AND contype='c'
    AND (SELECT attnum FROM pg_attribute WHERE attrelid=conrelid AND attname='api_key')=ANY(conkey);
  EXECUTE format('ALTER TABLE dsh_phalanx.platform_search_settings DROP CONSTRAINT %I', old_check);
END
$migration$;
ALTER TABLE dsh_phalanx.platform_search_settings
  ADD CHECK(NOT enabled OR api_key IS NOT NULL OR credential_id IS NOT NULL),
  ADD CHECK(api_key IS NULL OR credential_id IS NULL);
`
