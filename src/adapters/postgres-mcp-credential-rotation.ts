import { randomUUID } from 'node:crypto'
import type { PlatformSql } from './platform-database.js'
import type { PlatformSecretCipher } from './platform-secret-codec.js'
import type { McpService } from '../domain/mcp-service.js'
import type { McpProtectedField } from './mcp-record-codec.js'
import { protectedTable } from './platform-secret-codec.js'

/** Keep superseded values under the MCP service's own AAD before replacing the platform envelope. */
export async function retainMcpRotation(sql: PlatformSql, cipher: PlatformSecretCipher, id: string, oldValue: string, owners: readonly string[]) {
  const retired: import('../ports/mcp-shared-runtime.js').McpCarrierGeneration[] = []
  const rows = await sql.query<{
    name: string
    configuration: Omit<McpService, 'name' | 'generation'>
    generation: string
    protected_fields: McpProtectedField[]
  }>('SELECT name,configuration,generation,protected_fields FROM dsh_phalanx.mcp_services WHERE name=ANY($1::text[]) ORDER BY name FOR UPDATE', [
    [...new Set(owners)],
  ])
  for (const row of rows) {
    const name = row.name
    const fields = [...row.protected_fields]
    const retain = async (service: McpService, scope: string): Promise<McpService> => {
      const candidate = service.catalogUpdate?.candidate
      const child = candidate && (await retain(candidate, scope + '/candidate'))
      const linked = service.credentialId === id || Object.values(service.credentialIds ?? {}).includes(id)
      if (!linked)
        return child !== candidate && child && service.catalogUpdate ? { ...service, catalogUpdate: { ...service.catalogUpdate, candidate: child } } : service
      retired.push({ name: service.name, generation: service.generation })
      const [counter] = await sql.query<{ last_generation: string }>(
        'UPDATE dsh_phalanx.mcp_metadata SET last_generation=last_generation+1 WHERE id=1 RETURNING last_generation',
      )
      const generation = Number(counter?.last_generation)
      if (!Number.isSafeInteger(generation)) throw Error('Invalid MCP generation')
      const masks = [...(service.rotationMasks ?? [])]
      const field = 'rotationMasks/' + masks.length
      const encrypted = protectedTable('mcp_secrets').encrypt(cipher, JSON.stringify([name, scope]), field, oldValue)
      await sql.query('INSERT INTO dsh_phalanx.mcp_secrets(service,scope,field,value) VALUES($1,$2,$3,$4)', [name, scope, field, JSON.stringify(encrypted)])
      fields.push({ service: name, scope, field })
      masks.push('')
      return {
        ...service,
        generation,
        rotationMasks: masks,
        ...(service.catalog && ['preparing', 'testing'].includes(service.catalog.status) ? { catalog: { ...service.catalog, status: 'failed' } } : {}),
        ...(child && service.catalogUpdate ? { catalogUpdate: { ...service.catalogUpdate, baseGeneration: generation, candidate: child } } : {}),
      }
    }
    const original = { ...row.configuration, name, generation: Number(row.generation) }
    const retained = await retain(original, 'current')
    if (retained === original) continue
    const { name: ignored, generation, ...configuration } = retained
    void ignored
    await sql.query('UPDATE dsh_phalanx.mcp_services SET configuration=$2,protected_fields=$3,generation=$4,row_revision=$5 WHERE name=$1', [
      name,
      JSON.stringify(configuration),
      JSON.stringify(fields),
      generation,
      randomUUID(),
    ])
  }
  return retired
}
