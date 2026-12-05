import type { PlatformDatabase } from './platform-database.js'
import { repositorySql, repositoryTransaction, type RowRepositoryConnection } from './postgres-row-repository.js'
/** Facts the synchronous plugin admission fence observes, including cascade parents. */
const authorizationTables = [
  'accounts',
  'groups',
  'plugin_library',
  'plugin_runtime_dependencies',
  'plugin_grants',
  'plugin_choices',
  'plugin_access_settings',
  'plugin_upstream_settings',
  'plugin_upstreams',
].map(table => 'dsh_phalanx.' + table)

export type PluginRepositoryConnection = RowRepositoryConnection
export const pluginSql = repositorySql
export const pluginTransaction = repositoryTransaction
/** A preexisting library row keeps its initial fallback when it is next saved. */
export const pluginServiceGeneration = "COALESCE(plugin.configuration->>'serviceDeliveryGeneration', 'legacy:' || plugin.revision::text)"
const credentialRotations = new WeakMap<PlatformDatabase, number>()

/** Only committed rotations of credentials bound to plugins affect in-flight plugin grants. */
export function pluginCredentialRotated(database: PlatformDatabase) {
  credentialRotations.set(database, (credentialRotations.get(database) ?? 0) + 1)
}

export function pluginAuthorizationRevision(connection: PluginRepositoryConnection): string {
  if ('sql' in connection) throw Error('A transaction repository has no synchronous authorization view')
  return connection.writeRevision(authorizationTables) + ':' + (credentialRotations.get(connection) ?? 0)
}
