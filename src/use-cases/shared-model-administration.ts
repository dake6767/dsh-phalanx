import type { CommunityAccountActor } from '../domain/community-account.js'
import { CommunityAuthenticationError } from '../domain/community-account.js'
import type { CommunityModelAction, CommunityModelSettings, CommunityProviderInput } from '../domain/admin-contract.js'
import { BusinessRuleError } from '../domain/business-error.js'
import { enabledSharedModels, isModelInput, isProviderProtocol, knownModelInput, sharedModelSettings, type SharedProvider } from '../domain/shared-models.js'
import type { CommunityAccountStorePort } from '../ports/community-accounts.js'
import { validSharedModelKey } from '../domain/platform-credential.js'
import type { SharedModelStorePort } from '../ports/shared-models.js'

/** Shared supply decisions; no credential-bearing response leaves this owner. */
export class SharedModelAdministration {
  constructor(
    private readonly accounts: Pick<CommunityAccountStorePort, 'get'>,
    private readonly store: SharedModelStorePort,
  ) {}
  configured(): boolean {
    return enabledSharedModels(this.store.read()).length > 0
  }
  async list(actor: CommunityAccountActor): Promise<CommunityModelSettings> {
    await this.assertAdmin(actor)
    return sharedModelSettings(this.store.read())
  }
  async execute(actor: CommunityAccountActor, input: CommunityModelAction): Promise<CommunityModelSettings> {
    await this.assertAdmin(actor)
    const current = this.store.read()
    if (input.revision !== current.revision)
      throw new BusinessRuleError('conflict', 'Model settings changed. Reload before saving.', 'model-revision-conflict', {
        expectedRevision: current.revision,
        receivedRevision: input.revision,
      })
    let providers = [...current.providers]
    if (input.action === 'save-provider') {
      const existing = providers.find(provider => provider.id === input.provider.id)
      if (input.provider.id !== undefined && existing === undefined) throw new BusinessRuleError('missing', 'Provider was not found', 'provider-not-found')
      const provider = this.provider(input.provider, existing)
      providers = [...providers.filter(row => row.id !== provider.id), provider]
    } else if (input.action === 'delete-provider') {
      if (!providers.some(provider => provider.id === input.providerId)) throw new BusinessRuleError('missing', 'Provider was not found', 'provider-not-found')
      providers = providers.filter(provider => provider.id !== input.providerId)
    }
    const next = {
      revision: current.revision + 1,
      providers,
      defaultModelId: input.defaultModelId === undefined ? current.defaultModelId : input.defaultModelId,
    }
    const enabled = enabledSharedModels(next)
    if (next.defaultModelId === null && current.defaultModelId === null && enabled.length > 0) next.defaultModelId = enabled[0]!.model.id
    if (
      (next.defaultModelId !== null && !enabled.some(row => row.model.id === next.defaultModelId)) ||
      ((enabled.length > 0 || current.defaultModelId !== null) && next.defaultModelId === null)
    )
      throw new BusinessRuleError(
        'invalid',
        'Choose an enabled replacement default before disabling or deleting the current default.',
        'model-default-required',
      )
    await this.store.save(next)
    return sharedModelSettings(this.store.read())
  }
  private provider(input: CommunityProviderInput, existing?: SharedProvider): SharedProvider {
    const invalid = () =>
      new BusinessRuleError('invalid', 'Provide a name, an HTTP(S) Base URL, a valid key and distinct model identifiers.', 'provider-invalid')
    if (
      typeof input.name !== 'string' ||
      input.name.trim() === '' ||
      input.name.length > 128 ||
      typeof input.enabled !== 'boolean' ||
      !Array.isArray(input.models)
    )
      throw invalid()
    // One supplier uses one protocol; unsupported values name the protocols this version supports.
    if (!isProviderProtocol(input.apiFormat))
      throw new BusinessRuleError('invalid', 'Protocol must be Anthropic Messages, OpenAI Chat Completions or OpenAI Responses.', 'provider-protocol-invalid')
    let url: URL
    try {
      url = new URL(input.baseUrl)
    } catch {
      throw invalid()
    }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw invalid()
    if (input.credentialId !== undefined && (typeof input.credentialId !== 'string' || !input.credentialId.trim() || input.apiKey)) throw invalid()
    if (input.apiKey !== undefined && typeof input.apiKey !== 'string') throw invalid()
    const credentialId = input.credentialId ?? (input.apiKey ? undefined : existing?.credentialId)
    const apiKey = credentialId ? '' : input.apiKey || existing?.apiKey || ''
    if (!credentialId && !validSharedModelKey(apiKey)) throw invalid()
    const seen = new Set<string>()
    const ids = new Set<string>()
    const models = input.models.map(model => {
      if (typeof model.name !== 'string' || model.name.trim() === '' || model.name.length > 256 || typeof model.enabled !== 'boolean' || seen.has(model.name))
        throw invalid()
      if (model.input !== undefined && !isModelInput(model.input))
        throw new BusinessRuleError('invalid', 'Model input must be text or text+image.', 'model-input-invalid')
      if (model.reasoning !== undefined && typeof model.reasoning !== 'boolean')
        throw new BusinessRuleError('invalid', 'Model reasoning must be enabled or disabled.', 'model-reasoning-invalid')
      seen.add(model.name)
      const prior = existing?.models.find(row => (model.id === undefined ? row.name === model.name : row.id === model.id))
      if (model.id !== undefined && prior === undefined) throw invalid()
      const id = prior?.id ?? this.store.newId()
      if (ids.has(id)) throw invalid()
      ids.add(id)
      // A stored row keeps its administrator-declared input; only a new row takes the known-model default.
      return {
        id,
        name: model.name,
        enabled: model.enabled,
        input: model.input ?? prior?.input ?? knownModelInput(model.name),
        reasoning: model.reasoning ?? prior?.reasoning ?? false,
      }
    })
    return {
      id: existing?.id ?? this.store.newId(),
      name: input.name.trim(),
      baseUrl: url.href.replace(/\/+$/u, ''),
      apiKey,
      ...(credentialId ? { credentialId } : {}),
      apiFormat: input.apiFormat,
      enabled: input.enabled,
      models,
    }
  }
  private async assertAdmin(actor: CommunityAccountActor): Promise<void> {
    const current = await this.accounts.get(actor.username)
    if (current === undefined || current.disabled || current.spaceId !== actor.spaceId || current.sessionEpoch !== actor.sessionEpoch)
      throw new CommunityAuthenticationError('Sign in is required', 'sign-in-required')
    if (!current.admin) throw new BusinessRuleError('forbidden', 'Administrator access is required', 'admin-required')
  }
}
