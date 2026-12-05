import { pluginCredentialRotated } from './postgres-plugin-repository.js'
import { retainMcpRotation } from './postgres-mcp-credential-rotation.js'
import { randomUUID } from 'node:crypto'
import type {
  PlatformCredentialChange,
  PlatformCredentialDetail,
  PlatformCredentialInput,
  PlatformCredentialReference,
  PlatformCredentialSummary,
} from '../domain/admin-contract.js'
import { BusinessRuleError } from '../domain/business-error.js'
import { type PlatformCredentialRules, missingCredential } from '../domain/platform-credential.js'
import { PlatformDatabaseError } from '../domain/platform-database.js'
import type { PlatformSecretEnvelope } from '../domain/platform-secret.js'
import type { PlatformCredentialStore } from '../ports/platform-credentials.js'
import type { PlatformDatabase, PlatformSql } from './platform-database.js'
import { protectedTable, type PlatformSecretCipher } from './platform-secret-codec.js'

const secrets = protectedTable('platform_credentials')
const columns = 'c.id,c.name,c.notes,c.revision,c.suffix,c.created_at,c.updated_at'
type Row = { id: string; name: string; notes: string; revision: string; suffix: string; created_at: Date; updated_at: Date; reference_count: number }

function summary(row: Row): PlatformCredentialSummary {
  return {
    id: row.id,
    name: row.name,
    notes: row.notes,
    revision: Number(row.revision),
    configured: true,
    suffix: row.suffix,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    referenceCount: row.reference_count,
  }
}

async function detail(sql: PlatformSql, id: string): Promise<PlatformCredentialDetail> {
  const [row] = await sql.query<Row & { refs: PlatformCredentialReference[] }>(
    `SELECT ${columns},
    COALESCE((SELECT json_agg(jsonb_strip_nulls(jsonb_build_object('ownerKind',r.owner_kind,'ownerKey',r.owner_key,'slotKey',r.slot_key,'ownerName',p.configuration->>'name'))
      ORDER BY r.owner_kind,r.owner_key,r.slot_key) FROM dsh_phalanx.platform_credential_references r
      LEFT JOIN dsh_phalanx.shared_model_providers p ON r.owner_kind='shared-model' AND p.id=r.owner_key WHERE r.credential_id=c.id),'[]') AS refs
    FROM dsh_phalanx.platform_credentials c WHERE c.id=$1`,
    [id],
  )
  if (!row) throw missingCredential()
  return { ...summary({ ...row, reference_count: row.refs.length }), references: row.refs }
}

function protectedValue(cipher: PlatformSecretCipher, id: string, secret: string) {
  const chars = Array.from(secret)
  // Do not reveal the complete value of short credentials.
  return [JSON.stringify(secrets.encrypt(cipher, id, 'secret', secret)), chars.length <= 4 ? '' : chars.slice(-4).join('')]
}

function nameConflict(error: unknown): never {
  if (error instanceof PlatformDatabaseError && error.sqlState === '23505')
    throw new BusinessRuleError('conflict', 'A platform credential already uses this name.', 'platform-credential-duplicate')
  throw error
}

export function resolvePlatformCredential(cipher: PlatformSecretCipher, id: string, envelope: PlatformSecretEnvelope) {
  return secrets.decrypt(cipher, id, 'secret', envelope)
}

/** Acquire the credential lock before taking the consumer's lock. Rotation takes the conflicting exclusive lock. */
export async function lockCredentialBinding(
  sql: PlatformSql,
  cipher: PlatformSecretCipher,
  id: string,
  reference: PlatformCredentialReference,
  rules: PlatformCredentialRules,
) {
  const [row] = await sql.query<{ secret: PlatformSecretEnvelope }>('SELECT secret FROM dsh_phalanx.platform_credentials WHERE id=$1 FOR SHARE', [id])
  if (!row) throw missingCredential()
  const value = resolvePlatformCredential(cipher, id, row.secret)
  rules.check(value, [reference])
  return value
}

export async function replaceCredentialReference(sql: PlatformSql, reference: PlatformCredentialReference, id: string | null) {
  const slot = [reference.ownerKind, reference.ownerKey, reference.slotKey]
  if (id === null) {
    await sql.query('DELETE FROM dsh_phalanx.platform_credential_references WHERE owner_kind=$1 AND owner_key=$2 AND slot_key=$3', slot)
    return
  }
  await sql.query(
    `INSERT INTO dsh_phalanx.platform_credential_references(owner_kind,owner_key,slot_key,credential_id) VALUES($1,$2,$3,$4)
    ON CONFLICT(owner_kind,owner_key,slot_key) DO UPDATE SET credential_id=EXCLUDED.credential_id`,
    [...slot, id],
  )
}

export class PostgresPlatformCredentials implements PlatformCredentialStore {
  constructor(
    private readonly database: PlatformDatabase,
    private readonly carriers?: import('../ports/mcp-shared-runtime.js').McpCredentialRetirement,
  ) {}
  async list() {
    const rows = await this.database.query<Row>(`SELECT ${columns},count(r.credential_id)::integer AS reference_count FROM dsh_phalanx.platform_credentials c
      LEFT JOIN dsh_phalanx.platform_credential_references r ON r.credential_id=c.id GROUP BY c.id ORDER BY lower(c.name),c.id`)
    return rows.map(summary)
  }
  get(id: string) {
    return detail(this.database, id)
  }

  async create(input: Required<PlatformCredentialInput>) {
    const id = randomUUID()
    try {
      return await this.database.transaction(async sql => {
        await sql.query('INSERT INTO dsh_phalanx.platform_credentials(id,name,notes,secret,suffix) VALUES($1,$2,$3,$4,$5)', [
          id,
          input.name,
          input.notes,
          ...protectedValue(this.database.cipher(), id, input.secret),
        ])
        return detail(sql, id)
      })
    } catch (error) {
      return nameConflict(error)
    }
  }

  async change(id: string, change: PlatformCredentialChange, validate: (current: PlatformCredentialDetail) => void) {
    let retired: import('../ports/mcp-shared-runtime.js').McpCarrierGeneration[] = []
    let stopped: Promise<void> | undefined
    try {
      return await this.database.transaction(
        async sql => {
          const [locked] = await sql.query<{ secret: PlatformSecretEnvelope }>('SELECT secret FROM dsh_phalanx.platform_credentials WHERE id=$1 FOR UPDATE', [
            id,
          ])
          const current = await detail(sql, id)
          validate(current)
          if (change.action === 'delete') {
            await sql.query('DELETE FROM dsh_phalanx.platform_credentials WHERE id=$1', [id])
            return current
          }
          if (change.action === 'rotate') {
            const owners = current.references.filter(ref => ref.ownerKind === 'mcp-service').map(ref => ref.ownerKey)
            if (owners.length)
              retired = await retainMcpRotation(sql, this.database.cipher(), id, resolvePlatformCredential(this.database.cipher(), id, locked!.secret), owners)
            await sql.query('UPDATE dsh_phalanx.platform_credentials SET secret=$2,suffix=$3,revision=revision+1,updated_at=clock_timestamp() WHERE id=$1', [
              id,
              ...protectedValue(this.database.cipher(), id, change.secret),
            ])
          } else {
            await sql.query('UPDATE dsh_phalanx.platform_credentials SET name=$2,notes=$3,revision=revision+1,updated_at=clock_timestamp() WHERE id=$1', [
              id,
              change.name,
              change.notes,
            ])
          }
          return detail(sql, id)
        },
        current => {
          if (retired.length) {
            stopped = this.carriers?.retireCredential(id, retired)
            void stopped?.catch(() => {})
          }
          if (change.action === 'rotate' && current.references.some(ref => ref.ownerKind === 'plugin-upstream' || ref.ownerKind === 'plugin-service'))
            pluginCredentialRotated(this.database)
        },
      )
    } catch (error) {
      return nameConflict(error)
    } finally {
      await stopped
    }
  }
}
