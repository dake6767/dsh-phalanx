import type { PlatformCredentialSummary, PlatformCredentialDetail, PlatformCredentialInput, PlatformCredentialChange } from '../domain/admin-contract.js'

export interface PlatformCredentialStore {
  list(): Promise<readonly PlatformCredentialSummary[]>
  get(id: string): Promise<PlatformCredentialDetail>
  create(input: Required<PlatformCredentialInput>): Promise<PlatformCredentialDetail>
  /** Validate the locked revision and references in the transaction that changes this row. */
  change(id: string, change: PlatformCredentialChange, validate: (current: PlatformCredentialDetail) => void): Promise<PlatformCredentialDetail>
}
