import type { PlatformCredentialSummary, PlatformCredentialDetail, PlatformCredentialInput, PlatformCredentialChange } from '../../src/domain/admin-contract'
import { request } from './community-api'

const path = '/admin/api/credentials'
const post = (input: PlatformCredentialInput | PlatformCredentialChange) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(input),
})

export const platformCredentials = (signal?: AbortSignal) => request<PlatformCredentialSummary[]>(path, { signal })
export const credentialDetail = (id: string) => request<PlatformCredentialDetail>(path + '/' + encodeURIComponent(id))
export const createCredential = (input: PlatformCredentialInput) => request<PlatformCredentialDetail>(path, post(input))
export const changeCredential = (id: string, input: PlatformCredentialChange) =>
  request<PlatformCredentialDetail>(path + '/' + encodeURIComponent(id), post(input))
export function matchingCredentials(rows: readonly PlatformCredentialSummary[], query: string) {
  const term = query.trim().toLowerCase()
  return rows.filter(row => row.name.toLowerCase().includes(term) || row.notes.toLowerCase().includes(term))
}
