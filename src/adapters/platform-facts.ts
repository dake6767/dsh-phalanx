import { existsSync } from 'node:fs'
import { communitySchemas } from './community-schemas.js'
import type { PlatformSchema } from './platform-schema-registry.js'
import { join } from 'node:path'
import { downloadSourceSelection, type DownloadSourceSelection } from '../domain/download-source.js'
import { PlatformDatabaseError } from '../domain/platform-database.js'
import { FilePlatformDatabaseConfig } from './platform-database-config.js'
import { readRegisteredSchemaVersions, platformDatabasePool, inspectPlatformDatabaseSession } from './platform-database-inspection.js'

import { readUserStorageRecord } from './postgres-user-storage-facts.js'
import { assertOwnedDirectory, mountIdentity, readStorageMarker } from './user-storage-files.js'

/**
 * Read-only facts the installer and upgrader need, served by the installed platform
 * so they never open PostgreSQL or parse platform files themselves. Nothing here
 * migrates, locks or writes; a missing schema reads as "nothing saved yet".
 */

/** The download choice an administrator saved, or undefined when none is saved. */
export async function savedDownloadSources(configFile: string, dataRoot: string): Promise<DownloadSourceSelection | undefined> {
  // A deployment that has not selected its database yet has nothing saved; its local choice applies.
  if (!existsSync(configFile)) return undefined
  const pool = platformDatabasePool(FilePlatformDatabaseConfig.open(configFile, dataRoot).connection)
  let row: { selection: unknown } | undefined
  try {
    const [present] = (await pool.query<{ table: string | null }>("SELECT to_regclass('dsh_phalanx.download_sources')::text AS table")).rows
    if (!present?.table) return undefined
    row = (await pool.query<{ selection: unknown }>('SELECT selection FROM dsh_phalanx.download_sources WHERE id=1')).rows[0]
  } catch {
    // Only failing to reach or query the database is "unavailable"; a malformed saved row is reported below.
    throw new PlatformDatabaseError('unavailable', 'Platform database is unavailable; check the database service and connection settings')
  } finally {
    await pool.end()
  }
  if (!row) return undefined
  try {
    return downloadSourceSelection(row.selection)
  } catch {
    throw Error('The saved download sources in the platform database are invalid; save them again in Administration')
  }
}

/** Library rows the startup budget counts: whether removal is pending, the target last checked, and a pending replacement. */
export interface PluginBudgetRow {
  readonly removing: boolean
  readonly checkedFor: string | null
  readonly replacement: boolean
}

/** Read-only PostgreSQL library projection; missing pre-initialization schema is empty. */
export async function pluginBudgetRows(configFile: string, dataRoot: string): Promise<readonly PluginBudgetRow[]> {
  if (!existsSync(configFile)) return []
  const pool = platformDatabasePool(FilePlatformDatabaseConfig.open(configFile, dataRoot).connection)
  try {
    const [present] = (await pool.query<{ table: string | null }>("SELECT to_regclass('dsh_phalanx.plugin_library')::text AS table")).rows
    if (!present?.table) return []
    return (
      await pool.query<{ configuration: { checkedFor?: string }; replacement: unknown }>(
        'SELECT configuration,replacement FROM dsh_phalanx.plugin_library ORDER BY package_name',
      )
    ).rows.map(({ configuration, replacement }) => ({ removing: false, checkedFor: configuration.checkedFor ?? null, replacement: Boolean(replacement) }))
  } catch {
    throw new PlatformDatabaseError('unavailable', 'Platform database is unavailable; check the database service and connection settings')
  } finally {
    await pool.end()
  }
}

/** The installed registry and its recorded versions, without initializing platform state. */
export async function registeredSchemaVersions(configFile: string, dataRoot: string, additional?: readonly PlatformSchema[]) {
  if (!existsSync(configFile)) throw new PlatformDatabaseError('unavailable', 'Platform database is unavailable; select its connection settings first')
  const pool = platformDatabasePool(FilePlatformDatabaseConfig.open(configFile, dataRoot).connection)
  try {
    return await readRegisteredSchemaVersions(pool, communitySchemas(additional))
  } catch {
    throw new PlatformDatabaseError('unavailable', 'Platform database is unavailable; check the database service and connection settings')
  } finally {
    await pool.end()
  }
}

/** Verify the installed deployment's database and the dedicated external member storage. */
export async function verifiedUserStorage(configFile: string, dataRoot: string) {
  const saved = FilePlatformDatabaseConfig.open(configFile, dataRoot)
  if (!saved.deploymentId || !saved.selection) throw Error('The deployment database is not selected')
  const pool = platformDatabasePool(saved.connection)
  try {
    const client = await pool.connect()
    try {
      const inspection = await inspectPlatformDatabaseSession(client, saved.security.registry.masterFingerprint, saved.deploymentId)
      if (!inspection.ok || inspection.schema === 'empty') throw Error('The database does not verify the installed deployment')
      const record = await readUserStorageRecord({ query: async (text, values) => (await client.query(text, values ? [...values] : undefined)).rows })
      if (!record?.binding) throw Error('The deployment has no external member storage binding')
      const { path, id, mount } = record.binding
      const expectedMount: { path: string } = JSON.parse(mount)
      assertOwnedDirectory(path)
      const marker = readStorageMarker(join(path, '.dsh-phalanx-storage.json'))
      if (marker.id !== id || marker.owner !== record.owner || mountIdentity(path, true, expectedMount.path) !== mount)
        throw Error('External member storage ownership changed')
      return record
    } finally {
      client.release()
    }
  } finally {
    await pool.end()
  }
}
