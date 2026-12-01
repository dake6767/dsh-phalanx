import { PLATFORM_SCHEMAS, registeredSchemas, type PlatformSchema } from './platform-schema-registry.js'

/** Runtime migration and distribution metadata use the same ordered definitions. */
export function communitySchemas(additional: readonly PlatformSchema[] = []): readonly PlatformSchema[] {
  return registeredSchemas([...PLATFORM_SCHEMAS, ...additional])
}

export function communitySchemaInventory(additional?: readonly PlatformSchema[]) {
  return communitySchemas(additional).map(schema => ({ name: schema.name, target: schema.migrations.at(-1)!.version }))
}
