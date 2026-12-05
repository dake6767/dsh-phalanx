import type { PluginInstalledServices } from '../ports/plugin-access.js'
import { missingCredential, platformCredentialRules } from '../domain/platform-credential.js'
import type { PluginUpstream } from '../domain/plugin-upstream.js'
import type { PlatformSecretEnvelope } from '../domain/platform-secret.js'
import type { PlatformSql } from './platform-database.js'
import type { PlatformSecretCipher } from './platform-secret-codec.js'
import { resolvePlatformCredential, replaceCredentialReference } from './postgres-platform-credentials.js'

type PluginOwner = 'plugin-upstream' | 'plugin-service'
export type PluginCredentialRows = Record<string, { id: string; secret: PlatformSecretEnvelope }>

/** Read references and inline metadata in the same statement snapshot. */
export function pluginCredentialRows(kind: PluginOwner, table: 'plugin_upstream_settings' | 'plugin_access_settings') {
  return `COALESCE((SELECT jsonb_object_agg(r.slot_key, jsonb_build_object('id',c.id,'secret',c.secret))
    FROM dsh_phalanx.platform_credential_references r JOIN dsh_phalanx.platform_credentials c ON c.id=r.credential_id
    WHERE r.owner_kind='${kind}' AND r.owner_key=${table}.package_name),'{}'::jsonb)`
}

export const pluginUpstreamSlot = (row: Pick<PluginUpstream, 'name' | 'nativeServiceOnly'>) => (row.nativeServiceOnly ? 'image/' : 'upstream/') + row.name

// Only a field mapped to the provider key is sent in an Authorization header.
export function nativePluginCredentialSlots(configuration: PluginInstalledServices['configuration'] | undefined) {
  const keys = new Set(
    configuration?.slots.flatMap(slot =>
      slot.backends.flatMap(backend => (backend.upstream.key ? [JSON.stringify([slot.id, backend.id, backend.upstream.key])] : [])),
    ),
  )
  return (position: string) => (keys.has(position) ? 'key/' : 'field/') + position
}

export async function lockPluginCredentials(
  sql: PlatformSql,
  cipher: PlatformSecretCipher,
  kind: PluginOwner,
  packageName: string,
  bindings: ReadonlyMap<string, string>,
  rules = platformCredentialRules,
) {
  const ids = [...new Set(bindings.values())]
  const rows = ids.length
    ? await sql.query<{ id: string; secret: PlatformSecretEnvelope }>(
        'SELECT id,secret FROM dsh_phalanx.platform_credentials WHERE id=ANY($1::text[]) ORDER BY id FOR SHARE',
        [ids],
      )
    : []
  if (rows.length !== ids.length) throw missingCredential()
  const envelopes = new Map(rows.map(row => [row.id, row.secret]))
  // Check new bindings under both locks. Retaining an existing broken binding must not block repair of a sibling.
  return (previous: ReadonlyMap<string, string>) => {
    for (const [slotKey, id] of bindings) {
      if (previous.get(slotKey) === id) continue
      const value = resolvePlatformCredential(cipher, id, envelopes.get(id)!)
      rules.check(value, [{ ownerKind: kind, ownerKey: packageName, slotKey }])
    }
  }
}

export async function replacePluginCredentials(sql: PlatformSql, kind: PluginOwner, packageName: string, bindings: ReadonlyMap<string, string>) {
  await sql.query('DELETE FROM dsh_phalanx.platform_credential_references WHERE owner_kind=$1 AND owner_key=$2 AND NOT(slot_key=ANY($3::text[]))', [
    kind,
    packageName,
    [...bindings.keys()],
  ])
  for (const [slotKey, id] of bindings) await replaceCredentialReference(sql, { ownerKind: kind, ownerKey: packageName, slotKey }, id)
}
