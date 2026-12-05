import { platformCredentialSchema } from './platform-credential-schema.js'
import { accountSchema } from './platform-account-schema.js'
import { memberBrowserSchema } from './platform-browser-schema.js'
import { catalogSchema } from './platform-catalog-schema.js'
import { contributionSchema } from './platform-contribution-schema.js'
import { expertSchema } from './platform-expert-schema.js'
import { mcpRelationsSchema } from './platform-mcp-schema.js'
import { pluginSchema } from './platform-plugin-schema.js'
import { runtimeSchema } from './platform-runtime-schema.js'
import { protectedConfigurationSchema, secretSchema } from './platform-secret-schema.js'
import { skillSchema } from './platform-skill-schema.js'
import { spaceSchema } from './platform-space-schema.js'
import { usageSchema } from './platform-usage-schema.js'

export const PLATFORM_TABLES = [
  'schema_migrations',
  'platform_security',
  'groups',
  'accounts',
  'retired_accounts',
  'bootstrap_state',
  'usage_records',
  'usage_settings',
  'usage_model_hours',
  'usage_reported_days',
  'shared_model_settings',
  'shared_model_providers',
  'model_access_tokens',
  'session_signing_key',
  'plugin_library',
  'plugin_upstream_settings',
  'plugin_upstreams',
  'plugin_access_settings',
  'plugin_access_secrets',
  'contribution_setups',
  'contribution_setup_secrets',
  'platform_deployment',
  'master_key_backups',
  'download_sources',
  'plugin_uploads',
  'plugin_grants',
  'plugin_grant_receipts',
  'plugin_choices',
  'plugin_deliveries',
  'member_browser_dependencies',
  'member_browser_reservations',
  'skills',
  'skill_packs',
  'skill_pack_members',
  'skill_group_grants',
  'skill_selections',
  'pack_group_grants',
  'pack_selections',
  'skill_grant_receipts',
  'pack_grant_receipts',
  'execution_configurations',
  'execution_variables',
  'mcp_services',
  'mcp_secrets',
  'mcp_metadata',
  'mcp_group_settings',
  'mcp_group_grants',
  'mcp_member_settings',
  'mcp_selections',
  'mcp_preferences',
  'mcp_catalog_requests',
  'runtime_dependencies',
  'skill_runtime_dependencies',
  'plugin_runtime_dependencies',
  'mcp_runtime_dependencies',
  'execution_runtime_dependencies',
  'execution_limits',
  'experts',
  'expert_skills',
  'expert_skill_packs',
  'expert_plugins',
  'expert_mcp',
  'expert_models',
  'expert_metadata',
  'expert_group_settings',
  'expert_grants',
  'expert_member_settings',
  'expert_selections',
  'contributions',
  'catalog_installs',
  'catalog_requests',
  'instance_resource_settings',
  'instance_resource_overrides',
  'resident_instances',
  'environment_reset_history',
  'container_hostnames',
  'user_storage_identity',
  'user_storage_binding',
  'native_feature_group_settings',
  'native_plugin_baselines',
  'native_plugin_history',
  'platform_search_settings',
  'platform_credentials',
  'platform_credential_references',
  'platform_voice_settings',
  'member_voice_preferences',
] as const
/** Zero-argument platform routines introduced by recorded migrations, never unrelated schema functions. */
export const PLATFORM_ROUTINES = [
  { name: 'remove_pending_contributions', since: 13 },
  { name: 'advance_resource_revision_on_account_delete', since: 14 },
  { name: 'unlink_execution_credentials', since: 29 },
  { name: 'unlink_plugin_credentials', since: 29 },
] as const
export const PLATFORM_RELATIONS = [...PLATFORM_TABLES, 'usage_records_id_seq']
export const platformCoreSchema = `CREATE SCHEMA IF NOT EXISTS dsh_phalanx;
  CREATE TABLE IF NOT EXISTS dsh_phalanx.schema_migrations(version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE IF NOT EXISTS dsh_phalanx.platform_security(id integer PRIMARY KEY CHECK(id=1), registry jsonb NOT NULL);`
export const platformDeploymentSchema = 'CREATE TABLE dsh_phalanx.platform_deployment(id integer PRIMARY KEY CHECK(id=1),deployment_id text NOT NULL)'

export const platformBackupSchema = `CREATE TABLE dsh_phalanx.master_key_backups(fingerprint text PRIMARY KEY,username text NOT NULL,space_id text NOT NULL,confirmed_at timestamptz NOT NULL DEFAULT now());`
/** One deployment-wide selection; absent until an administrator saves, so the installed choice applies. */
export const platformDownloadSourcesSchema = `CREATE TABLE dsh_phalanx.download_sources(id integer PRIMARY KEY CHECK(id=1),selection jsonb NOT NULL CHECK(jsonb_typeof(selection)='object'),revision bigint NOT NULL CHECK(revision>0));`

const nativeFeatureSchema = `CREATE TABLE dsh_phalanx.native_feature_group_settings(
  group_id text PRIMARY KEY REFERENCES dsh_phalanx.groups(id) ON DELETE CASCADE,
  disabled_ids text[] NOT NULL DEFAULT '{}',
  row_revision text NOT NULL
);`

/**
 * Ordered platform migrations. Version N is entry N; version 1 records the core
 * schema that every preparation applies first. Add a migration by appending one
 * entry with the next number; PLATFORM_SCHEMA_VERSION follows the last entry.
 * Never edit or reorder a released entry: deployed databases record which ran.
 */
export const PLATFORM_MIGRATIONS: readonly { readonly version: number; readonly name: string; readonly sql: string }[] = [
  { version: 1, name: 'core', sql: '' },
  { version: 2, name: 'usage records', sql: usageSchema },
  { version: 3, name: 'accounts', sql: accountSchema },
  { version: 4, name: 'protected models, tokens and session key', sql: secretSchema },
  { version: 5, name: 'protected plugin, MCP and execution configuration', sql: protectedConfigurationSchema },
  { version: 6, name: 'deployment identity', sql: platformDeploymentSchema },
  { version: 7, name: 'master-key backups', sql: platformBackupSchema },
  { version: 8, name: 'download sources', sql: platformDownloadSourcesSchema },
  { version: 9, name: 'plugin relations', sql: pluginSchema },
  { version: 10, name: 'skill relations', sql: skillSchema },
  { version: 11, name: 'MCP and runtime relations', sql: mcpRelationsSchema + runtimeSchema },
  { version: 12, name: 'expert relations', sql: expertSchema },
  { version: 13, name: 'contribution and catalog records', sql: contributionSchema + catalogSchema },
  { version: 14, name: 'space facts', sql: spaceSchema },
  { version: 15, name: 'retire legacy audit import markers', sql: 'DROP TABLE dsh_phalanx.usage_imports;' },
  { version: 16, name: 'group native features', sql: nativeFeatureSchema },
  {
    version: 17,
    name: 'native optional plugin eligibility',
    sql: `
    CREATE TABLE dsh_phalanx.native_plugin_baselines(
      space_id text PRIMARY KEY REFERENCES dsh_phalanx.accounts(space_id) ON DELETE CASCADE);
    CREATE TABLE dsh_phalanx.native_plugin_history(
      space_id text NOT NULL REFERENCES dsh_phalanx.native_plugin_baselines(space_id) ON DELETE CASCADE,
      bundle_name text NOT NULL, PRIMARY KEY(space_id,bundle_name));`,
  },
  {
    version: 18,
    name: 'plugin sources',
    // Earlier rows recorded no source. They are removed like a library removal (grants, selections,
    // settings and references cascade) so administrators add them again with a recorded source.
    // Catalog records keep their other items (runtime dependencies stay owned and removable by
    // uninstalling the entry) and record the plugin as detached, so updates never expect the removed row.
    sql: `
    CREATE TEMP TABLE sourceless_plugins ON COMMIT DROP AS
      SELECT package_name FROM dsh_phalanx.plugin_library WHERE NOT configuration ? 'source';
    UPDATE dsh_phalanx.catalog_installs c SET row_revision=gen_random_uuid()::text, record=jsonb_set(jsonb_set(c.record,'{entries}',
      COALESCE((SELECT jsonb_agg(e) FROM jsonb_array_elements(c.record->'entries') e
        WHERE NOT (e->>'kind'='plugin' AND e->>'name' IN (SELECT package_name FROM sourceless_plugins))),'[]'::jsonb)),
      '{detached}', COALESCE(c.record->'detached','[]'::jsonb) || (SELECT jsonb_agg(e) FROM jsonb_array_elements(c.record->'entries') e
        WHERE e->>'kind'='plugin' AND e->>'name' IN (SELECT package_name FROM sourceless_plugins)))
      WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(c.record->'entries') e
        WHERE e->>'kind'='plugin' AND e->>'name' IN (SELECT package_name FROM sourceless_plugins));
    DELETE FROM dsh_phalanx.plugin_library WHERE package_name IN (SELECT package_name FROM sourceless_plugins);`,
  },
  {
    version: 19,
    name: 'model reasoning usage',
    sql: 'ALTER TABLE dsh_phalanx.usage_model_hours ADD COLUMN reasoning_tokens bigint CHECK(reasoning_tokens >= 0);',
  },
  { version: 20, name: 'member plugin delivery integrity', sql: 'ALTER TABLE dsh_phalanx.plugin_deliveries ADD COLUMN integrity text;' },
  {
    version: 21,
    name: 'group app center visibility',
    sql: 'ALTER TABLE dsh_phalanx.native_feature_group_settings ADD COLUMN show_app_center boolean NOT NULL DEFAULT false;',
  },
  { version: 22, name: 'skill pack display metadata', sql: 'ALTER TABLE dsh_phalanx.skill_packs ADD COLUMN display jsonb;' },
  { version: 23, name: 'native plugin service delivery origin', sql: 'ALTER TABLE dsh_phalanx.plugin_deliveries ADD COLUMN service_origin text;' },
  {
    version: 24,
    name: 'member native service settings history',
    sql: 'ALTER TABLE dsh_phalanx.plugin_deliveries ADD COLUMN service_settings jsonb, ADD COLUMN resource_origin text;',
  },
  {
    version: 25,
    name: 'platform search settings',
    sql: `CREATE TABLE dsh_phalanx.platform_search_settings (
      id integer PRIMARY KEY CHECK(id=1),
      revision bigint NOT NULL CHECK(revision>=0),
      enabled boolean NOT NULL,
      api_key jsonb CHECK(NOT enabled OR api_key IS NOT NULL)
    );
    INSERT INTO dsh_phalanx.platform_search_settings(id,revision,enabled) VALUES(1,0,false);`,
  },
  {
    version: 26,
    name: 'platform voice settings',
    sql: `CREATE TABLE dsh_phalanx.platform_voice_settings (
      id integer PRIMARY KEY CHECK(id=1),
      revision bigint NOT NULL CHECK(revision>=0),
      enabled boolean NOT NULL,
      precision text NOT NULL CHECK(precision IN ('int8','fp32')),
      active_precision text CHECK(active_precision IN ('int8','fp32')),
      status text NOT NULL CHECK(status IN ('off','preparing','ready','failed')),
      failure text CHECK(failure IN ('download','integrity','storage')),
      CHECK(enabled=(status<>'off')),
      CHECK((status='failed')=(failure IS NOT NULL)),
      CHECK(status<>'ready' OR (active_precision IS NOT NULL AND active_precision=precision))
    );
    INSERT INTO dsh_phalanx.platform_voice_settings(id,revision,enabled,precision,status) VALUES(1,0,false,'int8','off');
    CREATE TABLE dsh_phalanx.member_voice_preferences (
      space_id text PRIMARY KEY REFERENCES dsh_phalanx.accounts(space_id) ON DELETE CASCADE,
      state text NOT NULL CHECK(state IN ('offering','offered','suspended'))
    );`,
  },
  { version: 27, name: 'member browser dependencies', sql: memberBrowserSchema },
  { version: 28, name: 'optional local account password', sql: 'ALTER TABLE dsh_phalanx.accounts ALTER COLUMN password_hash DROP NOT NULL;' },
  { version: 29, name: 'platform credentials', sql: platformCredentialSchema },
]

/** The newest version this code can prepare, always the last migration. */
export const PLATFORM_SCHEMA_VERSION = PLATFORM_MIGRATIONS.at(-1)!.version

/** Reuse the migration DDL, including identity/FK ownership, inside one transaction without requiring a second namespace. */
export function currentPlatformSchema(includeNamespace: boolean): string {
  return [platformCoreSchemaFor(includeNamespace), ...PLATFORM_MIGRATIONS.map(migration => migration.sql).filter(Boolean)]
    .map(sql => sql.replace(/;?\s*$/u, ';'))
    .join('\n')
}

export function platformCoreSchemaFor(includeNamespace: boolean): string {
  return includeNamespace ? platformCoreSchema : platformCoreSchema.replace('CREATE SCHEMA IF NOT EXISTS dsh_phalanx;', '')
}
