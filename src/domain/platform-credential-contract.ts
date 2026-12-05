export interface PlatformCredentialReference {
  readonly ownerKind: string
  readonly ownerKey: string
  readonly ownerName?: string
  readonly slotKey: string
}

export interface PlatformCredentialSummary {
  readonly id: string
  readonly name: string
  readonly notes: string
  readonly revision: number
  readonly suffix: string
  readonly configured: true
  readonly createdAt: string
  readonly updatedAt: string
  readonly referenceCount: number
}

export interface PlatformCredentialDetail extends PlatformCredentialSummary {
  readonly references: readonly PlatformCredentialReference[]
}

export interface PlatformCredentialInput {
  readonly name: string
  readonly notes?: string
  readonly secret: string
}

export type PlatformCredentialChange =
  | { readonly action: 'edit'; readonly revision: number; readonly name: string; readonly notes: string }
  | { readonly action: 'rotate'; readonly revision: number; readonly secret: string }
  | { readonly action: 'delete'; readonly revision: number }

export type PlatformCredentialLabel = Pick<PlatformCredentialSummary, 'name' | 'suffix'>

export function credentialLabel({ name, suffix }: PlatformCredentialLabel): string {
  return suffix ? name + ' · ••••' + suffix : name
}
