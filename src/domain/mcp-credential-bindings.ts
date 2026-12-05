import type { McpService } from './mcp-service.js'

/** The service owns both its active connection and any pending catalog candidate. */
export function mcpCredentialBindings(service: McpService, scope = 'current'): Map<string, string> {
  const slots = new Map<string, string>()
  if (service.credentialId) slots.set(scope + '/credential', service.credentialId)
  for (const [name, id] of Object.entries(service.credentialIds ?? {})) slots.set(scope + '/credentials/' + name, id)
  if (service.catalogUpdate?.candidate)
    for (const [slot, id] of mcpCredentialBindings(service.catalogUpdate.candidate, scope + '/candidate')) slots.set(slot, id)
  return slots
}

/** Keep reference identities while materializing a request-local value or an empty storage placeholder. */
export function withMcpCredentialValues(service: McpService, value: (id: string) => string | undefined): McpService {
  const { unreadableCredentialIds: ignored, ...metadata } = service
  void ignored
  const unreadable = new Set<string>()
  const resolve = (id: string) => {
    const secret = value(id)
    if (secret === undefined) unreadable.add(id)
    return secret ?? ''
  }
  const result = {
    ...metadata,
    ...(service.credentialId ? { credential: resolve(service.credentialId) } : {}),
    ...(service.credentialIds
      ? { credentials: { ...service.credentials, ...Object.fromEntries(Object.entries(service.credentialIds).map(([name, id]) => [name, resolve(id)])) } }
      : {}),
    ...(service.catalogUpdate?.candidate
      ? { catalogUpdate: { ...service.catalogUpdate, candidate: withMcpCredentialValues(service.catalogUpdate.candidate, value) } }
      : {}),
  }
  return unreadable.size ? { ...result, unreadableCredentialIds: [...unreadable] } : result
}
