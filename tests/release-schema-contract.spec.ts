import { PLATFORM_SCHEMA_VERSION } from '../src/adapters/platform-schema.js'
import { expect, it } from 'vitest'
import { releaseCompatibility } from '../scripts/release/schema-contract.mjs'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bindPackagedComposition } from '../scripts/release/composition.mjs'
import { communitySchemaInventory } from '../src/adapters/community-schemas.js'

it('derives every target and legacy accounts from the same ordered packaged registry', () => {
  const inventory = communitySchemaInventory([{ name: 'isolated_probe', migrations: [{ version: 1, name: 'probe', sql: '' }] }])
  const policy = {
    protocol: 3,
    schemas: [
      { name: 'dsh_phalanx', sourceMin: 15, sourceMax: PLATFORM_SCHEMA_VERSION },
      { name: 'isolated_probe', sourceMin: 0, sourceMax: 0 },
    ],
  }
  expect(releaseCompatibility(policy, inventory)).toEqual({
    ...policy,
    schemas: [
      { name: 'dsh_phalanx', sourceMin: 15, sourceMax: PLATFORM_SCHEMA_VERSION, target: PLATFORM_SCHEMA_VERSION },
      { name: 'isolated_probe', sourceMin: 0, sourceMax: 0, target: 1 },
    ],
    accounts: { sourceMin: 15, sourceMax: PLATFORM_SCHEMA_VERSION, target: PLATFORM_SCHEMA_VERSION },
  })
  for (const schemas of [
    policy.schemas.slice(0, 1),
    [...policy.schemas, { name: 'unregistered', sourceMin: 0, sourceMax: 0 }],
    [{ ...policy.schemas[0], sourceMax: PLATFORM_SCHEMA_VERSION + 1 }, policy.schemas[1]],
    [{ ...policy.schemas[0], target: PLATFORM_SCHEMA_VERSION }, policy.schemas[1]],
  ]) {
    expect(() => releaseCompatibility({ ...policy, schemas }, inventory)).toThrow()
  }
})

it('binds the packaged service and its manifest to the same production composition', async () => {
  const stage = await mkdtemp(join(tmpdir(), 'composition-package-'))
  try {
    const distribution = join(stage, 'dist/composition'),
      dependency = join(stage, 'node_modules/example-composition')
    await mkdir(distribution, { recursive: true })
    await mkdir(dependency, { recursive: true })
    await writeFile(join(stage, 'package.json'), JSON.stringify({ type: 'module', dependencies: { 'example-composition': '1.0.0' } }))
    await writeFile(join(dependency, 'package.json'), JSON.stringify({ name: 'example-composition', type: 'module', exports: './index.js' }))
    const extra = [{ name: 'packaged_notes', migrations: [{ version: 1, name: 'notes', sql: '' }] }]
    await writeFile(join(dependency, 'index.js'), `export const communityOptions = { schemas: ${JSON.stringify(extra)} }`)
    await expect(bindPackagedComposition(stage, 'missing-package')).rejects.toThrow('production dependency')
    const options = await bindPackagedComposition(stage, 'example-composition')
    expect(communitySchemaInventory(options.schemas)).toEqual([
      { name: 'dsh_phalanx', target: PLATFORM_SCHEMA_VERSION },
      { name: 'packaged_notes', target: 1 },
    ])
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
})
