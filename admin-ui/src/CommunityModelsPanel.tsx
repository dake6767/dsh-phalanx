import { usePlatformLanguage, CommunityCopyError } from './CommunityLanguage'
import type { PlatformMessageKey } from '../../src/domain/platform-copy'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@heroui/react/button'
import { Switch } from '@heroui/react/switch'
import type {
  CommunityModelAction,
  CommunityModelInput,
  CommunityModelSettings,
  CommunityProviderProtocol,
  CommunityProviderView,
} from '../../src/domain/admin-contract'
import { communityProviderProtocols, isProviderProtocol, knownModelInput } from '../../src/domain/shared-models'
import { CommunityApiRequestError, communityModels, updateCommunityModels } from './community-api'
import CommunityCredentialPicker, { type CredentialSelection } from './CommunityCredentialPicker'
import CommunityField from './CommunityField'
import CommunityGrantSection from './CommunityGrantSection'
import CommunitySelect from './CommunitySelect'
import CommunityDialog from './CommunityDialog'
import { useDraftGuard } from './useDraftGuard'
import CommunityMessage from './CommunityMessage'
import CommunityIcon from './CommunityIcon'
type ModelDraft = { id?: string; row: string; name: string; enabled: boolean; input: CommunityModelInput; reasoning: boolean }
type ProviderDraft = {
  id?: string
  name: string
  baseUrl: string
  apiFormat: CommunityProviderProtocol
  apiKey: string
  credential: CredentialSelection
  enabled: boolean
  models: ModelDraft[]
}
/** Selectable name of each upstream protocol, exhaustive over the domain enumeration. */
const protocolCopy: Record<CommunityProviderProtocol, PlatformMessageKey> = {
  'anthropic-messages': 'Anthropic Messages',
  'openai-completions': 'OpenAI Chat Completions',
  'openai-responses': 'OpenAI Responses',
}
/** Base URL label and description follow the selected upstream protocol. */
const baseUrlCopy: Record<CommunityProviderProtocol, { label: PlatformMessageKey; description: PlatformMessageKey }> = {
  'anthropic-messages': {
    label: 'Messages Base URL',
    description: 'Use the provider’s Messages prefix. The platform appends /v1/messages.',
  },
  'openai-completions': {
    label: 'Chat Completions Base URL',
    description: 'Use the provider’s Chat Completions prefix, usually ending in /v1. The platform appends /chat/completions.',
  },
  'openai-responses': {
    label: 'Responses Base URL',
    description: 'Use the provider’s Responses prefix, usually ending in /v1. The platform appends /responses.',
  },
}
// View-local row keys only; persistent model IDs are assigned by the server.
let nextDraftRow = 0
function newModelDraft(): ModelDraft {
  return { row: `draft:${nextDraftRow++}`, name: '', enabled: true, input: 'text', reasoning: false }
}
function draftOf(provider?: CommunityProviderView): ProviderDraft {
  return {
    ...(provider ? { id: provider.id } : {}),
    name: provider?.name ?? '',
    baseUrl: provider?.baseUrl ?? '',
    apiFormat: provider?.apiFormat ?? 'anthropic-messages',
    apiKey: '',
    credential: provider?.credentialId ? { mode: 'reference', id: provider.credentialId } : { mode: 'inline' },
    enabled: provider?.enabled ?? true,
    models: provider ? provider.models.map(model => ({ ...model, reasoning: model.reasoning === true, row: `saved:${model.id}` })) : [newModelDraft()],
  }
}
function configured(settings: CommunityModelSettings) {
  return settings.providers.some(provider => provider.enabled && provider.apiKey.configured && provider.models.some(model => model.enabled))
}
export default function CommunityModelsPanel({ onConfigured }: { onConfigured: (configured: boolean) => void }) {
  const { t, errorText } = usePlatformLanguage()
  const [settings, setSettings] = useState<CommunityModelSettings>()
  const current = useRef<CommunityModelSettings | undefined>(undefined)
  current.current = settings
  const [draft, setDraft] = useState<ProviderDraft>()
  const baseline = useRef('')
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const form = useRef<HTMLFormElement>(null)
  const providerName = useRef<HTMLInputElement>(null)
  const [focusRequest, setFocusRequest] = useState(0)
  useEffect(() => {
    if (!focusRequest) return
    // Transfer focus after the draft dialog's focus scope has restored its trigger.
    const frame = requestAnimationFrame(() => {
      providerName.current?.focus({ preventScroll: true })
      providerName.current?.scrollIntoView({ block: 'center' })
    })
    return () => cancelAnimationFrame(frame)
  }, [focusRequest])
  const [error, setError] = useState<unknown>()
  const [conflict, setConflict] = useState(false)
  const [notice, setNotice] = useState<PlatformMessageKey>()
  const [deleting, setDeleting] = useState<CommunityProviderView>()
  const select = (provider?: CommunityProviderView) => {
    const next = draftOf(provider)
    baseline.current = JSON.stringify(next)
    setDraft(next)
    setError(undefined)
    setConflict(false)
    setNotice(undefined)
  }
  useEffect(() => {
    const controller = new AbortController()
    void communityModels(controller.signal)
      .then(value => {
        setSettings(value)
        if (value.providers[0]) select(value.providers[0])
      })
      .catch(failure => {
        if (!controller.signal.aborted) setError(failure)
      })
    return () => controller.abort()
  }, [])
  const dirty = Boolean(draft && JSON.stringify(draft) !== baseline.current)
  const update = (patch: Partial<ProviderDraft>) => setDraft(value => (value ? { ...value, ...patch } : value))
  // A new row follows the known model table until the administrator moves its image switch.
  const inputTouched = useRef(new Set<string>())
  const onModelNameChange = (row: ModelDraft, name: string) =>
    update({
      models: (draft?.models ?? []).map(model =>
        model.row === row.row
          ? { ...model, name, input: model.id === undefined && !inputTouched.current.has(model.row) ? knownModelInput(name) : model.input }
          : model,
      ),
    })
  const onModelImagesChange = (row: ModelDraft, input: CommunityModelInput) => {
    inputTouched.current.add(row.row)
    update({ models: (draft?.models ?? []).map(model => (model.row === row.row ? { ...model, input } : model)) })
  }
  const removeModel = (row: ModelDraft) => {
    inputTouched.current.delete(row.row)
    update({ models: (draft?.models ?? []).filter(model => model.row !== row.row) })
  }
  const mutate = async (action: CommunityModelAction, message: PlatformMessageKey): Promise<CommunityModelSettings | undefined> => {
    if (submitting.current) return
    submitting.current = true
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    setConflict(false)
    try {
      const value = await updateCommunityModels(action)
      current.current = value
      setSettings(value)
      onConfigured(configured(value))
      setNotice(message)
      return value
    } catch (failure) {
      setError(failure)
      setConflict(failure instanceof CommunityApiRequestError && failure.status === 409)
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }
  const save = async () => {
    if (!settings || !draft || submitting.current) return false
    if (!form.current?.checkValidity()) {
      setError(new CommunityCopyError('Complete the required connection and model fields.'))
      return false
    }
    const { credential, apiKey, ...fields } = draft
    const value = await mutate(
      {
        revision: settings.revision,
        action: 'save-provider',
        provider: {
          ...fields,
          ...(credential.mode === 'reference' ? { credentialId: credential.id } : { apiKey }),
          models: draft.models.map(({ id, name, enabled, input, reasoning }) => ({ ...(id ? { id } : {}), name, enabled, input, reasoning })),
        },
      },
      'Provider saved.',
    )
    if (!value) return false
    const provider = draft.id
      ? value.providers.find(row => row.id === draft.id)
      : value.providers.find(row => !settings.providers.some(previous => previous.id === row.id))
    if (provider) {
      const next = draftOf(provider)
      baseline.current = JSON.stringify(next)
      setDraft(next)
    }
    return true
  }
  const guard = useDraftGuard(
    dirty,
    save,
    () => {
      if (draft) setDraft(JSON.parse(baseline.current) as ProviderDraft)
    },
    busy,
  )
  const addProvider = () => {
    const focus = () => setFocusRequest(value => value + 1)
    if (draft && !draft.id) focus()
    else
      guard.request(() => {
        select()
        focus()
      })
  }
  const reload = async () => {
    if (submitting.current) return
    submitting.current = true
    setBusy(true)
    try {
      const value = await communityModels()
      setSettings(value)
      select(value.providers.find(row => row.id === draft?.id) ?? value.providers[0])
    } catch (failure) {
      setError(failure)
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }
  const available =
    settings?.providers
      .filter(provider => provider.enabled)
      .flatMap(provider => provider.models.filter(model => model.enabled).map(model => ({ id: model.id, label: `${provider.name} / ${model.name}` }))) ?? []
  const storedProvider = settings?.providers.find(provider => provider.id === draft?.id)
  const storedKey = storedProvider?.credentialId ? undefined : storedProvider?.apiKey
  return (
    <>
      <section className="page-heading">
        <div>
          <h1>{t('Model management')}</h1>
          <p>{t('Configure shared providers and the platform default model.')}</p>
        </div>
        <Button className="primary-action" aria-pressed={Boolean(draft && !draft.id)} isDisabled={busy || !settings} onPress={addProvider}>
          <CommunityIcon name="plus" size={16} />
          {t('Add provider')}
        </Button>
      </section>
      <section id="model-settings" className="model-settings" aria-label={t('Model settings')}>
        <div className="panel settings-panel default-model">
          <div className="panel-top">
            <div>
              <h2>{t('Default shared model')}</h2>
              <p>{t('Choose a replacement default before disabling or deleting its current provider or model.')}</p>
            </div>
          </div>
          <div className="settings-panel-body">
            <CommunitySelect
              hideLabel
              label={t('Default shared model')}
              className="default-model-select"
              value={settings?.defaultModelId ?? null}
              options={available}
              placeholder={t('Choose a shared model')}
              disabled={busy || !available.length}
              onChange={id =>
                guard.request(() => {
                  if (current.current) void mutate({ revision: current.current.revision, action: 'set-default', defaultModelId: id }, 'Default model saved.')
                })
              }
            />
          </div>
        </div>
        {error !== undefined ? <CommunityMessage role="alert" status="danger" title={errorText(error)} /> : null}
        {notice ? <CommunityMessage role="status" status="success" title={t(notice)} /> : null}
        {conflict || (!settings && error) ? (
          <Button
            variant="secondary"
            isDisabled={busy}
            onPress={() =>
              guard.request(() => {
                void reload()
              })
            }
          >
            {t('Reload settings')}
          </Button>
        ) : null}
        {!settings && !error ? (
          <p role="status">{t('Loading model configuration…')}</p>
        ) : settings ? (
          <div className="provider-layout">
            <aside className="panel settings-panel provider-picker" aria-label={t('Providers')}>
              <div className="panel-top">
                <h2>{t('Providers')}</h2>
              </div>
              <div className="provider-options settings-panel-body">
                {!settings.providers.length ? (
                  <p>{t('No shared models configured.')}</p>
                ) : (
                  settings.providers.map(provider => (
                    <Button
                      key={provider.id}
                      className="provider-choice"
                      variant={draft?.id === provider.id ? 'secondary' : 'tertiary'}
                      aria-label={t('Select provider {name}', { name: provider.name })}
                      aria-pressed={draft?.id === provider.id}
                      isDisabled={busy}
                      onPress={() => {
                        if (draft?.id !== provider.id) guard.request(() => select(provider))
                      }}
                    >
                      <span className="provider-choice-body">
                        <strong>{provider.name}</strong>
                        <small>{t('{count} models · {status}', { count: provider.models.length, status: t(provider.enabled ? 'Enabled' : 'Disabled') })}</small>
                      </span>
                      <span className={`provider-choice-dot ${provider.enabled ? 'is-on' : ''}`} aria-hidden="true" />
                    </Button>
                  ))
                )}
              </div>
            </aside>
            {draft ? (
              <form
                ref={form}
                className="panel settings-panel provider-form"
                onSubmit={event => {
                  event.preventDefault()
                  void save()
                }}
              >
                <div className="panel-top">
                  <h2>{draft.id ? t('Provider configuration') : t('Add provider')}</h2>
                  {dirty ? <span className="badge">{t('Unsaved changes')}</span> : null}
                </div>
                <div className="settings-panel-body provider-form-fields plugin-settings-panel">
                  <CommunityGrantSection
                    title={t('Connection')}
                    action={
                      <Switch isSelected={draft.enabled} onChange={enabled => update({ enabled })} isDisabled={busy}>
                        <Switch.Content>
                          <Switch.Control>
                            <Switch.Thumb />
                          </Switch.Control>
                          {t('Provider enabled')}
                        </Switch.Content>
                      </Switch>
                    }
                  >
                    <CommunityField
                      inputRef={providerName}
                      label={t('Provider name')}
                      value={draft.name}
                      onChange={name => update({ name })}
                      required
                      disabled={busy}
                    />
                    <CommunitySelect
                      label={t('Protocol')}
                      value={draft.apiFormat}
                      options={communityProviderProtocols.map(id => ({ id, label: t(protocolCopy[id]) }))}
                      onChange={apiFormat => {
                        if (isProviderProtocol(apiFormat)) update({ apiFormat })
                      }}
                      disabled={busy}
                    />
                    <CommunityField
                      label={t(baseUrlCopy[draft.apiFormat].label)}
                      type="url"
                      value={draft.baseUrl}
                      onChange={baseUrl => update({ baseUrl })}
                      required
                      disabled={busy}
                      description={t(baseUrlCopy[draft.apiFormat].description)}
                    />
                    <CommunityCredentialPicker selection={draft.credential} onChange={credential => update({ credential, apiKey: '' })} disabled={busy}>
                      <CommunityField
                        label={t('API key')}
                        type="password"
                        autoComplete="new-password"
                        value={draft.apiKey}
                        onChange={apiKey => update({ apiKey })}
                        required={!storedKey?.configured}
                        disabled={busy}
                        description={
                          !draft.id
                            ? undefined
                            : !storedKey?.configured
                              ? t('No key configured.')
                              : storedKey.last4
                                ? t('Key configured (ending in {suffix}). Leave blank to keep it.', { suffix: storedKey.last4 })
                                : t('Key configured. Leave blank to keep it.')
                        }
                      />
                    </CommunityCredentialPicker>
                  </CommunityGrantSection>
                  <CommunityGrantSection
                    title={t('Models')}
                    action={
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        isDisabled={busy}
                        onPress={() => update({ models: [...draft.models, newModelDraft()] })}
                      >
                        {t('Add model')}
                      </Button>
                    }
                  >
                    {!draft.models.length ? (
                      <p className="grant-rows-empty">{t('Add at least one model before saving.')}</p>
                    ) : (
                      draft.models.map((model, index) => (
                        <div className="model-draft-row" key={model.row}>
                          <CommunityField
                            label={t('Model identifier {index}', { index: index + 1 })}
                            value={model.name}
                            onChange={name => onModelNameChange(model, name)}
                            required
                            disabled={busy}
                          />
                          <Switch
                            aria-label={t('Model {index} enabled', { index: index + 1 })}
                            isSelected={model.enabled}
                            onChange={enabled => update({ models: draft.models.map(row => (row.row === model.row ? { ...row, enabled } : row)) })}
                            isDisabled={busy}
                          >
                            <Switch.Content>
                              <Switch.Control>
                                <Switch.Thumb />
                              </Switch.Control>
                              {t('Enabled')}
                            </Switch.Content>
                          </Switch>
                          <Switch
                            aria-label={t('Model {index} supports images', { index: index + 1 })}
                            isSelected={model.input === 'text+image'}
                            onChange={selected => onModelImagesChange(model, selected ? 'text+image' : 'text')}
                            isDisabled={busy}
                          >
                            <Switch.Content>
                              <Switch.Control>
                                <Switch.Thumb />
                              </Switch.Control>
                              {t('Supports images')}
                            </Switch.Content>
                          </Switch>
                          <Switch
                            aria-label={t('Model {index} supports reasoning effort', { index: index + 1 })}
                            isSelected={model.reasoning}
                            onChange={reasoning => update({ models: draft.models.map(row => (row.row === model.row ? { ...row, reasoning } : row)) })}
                            isDisabled={busy}
                          >
                            <Switch.Content>
                              <Switch.Control>
                                <Switch.Thumb />
                              </Switch.Control>
                              {t('Supports reasoning effort')}
                            </Switch.Content>
                          </Switch>
                          <Button
                            type="button"
                            size="sm"
                            variant="tertiary"
                            aria-label={t('Remove model {index}', { index: index + 1 })}
                            isDisabled={busy}
                            onPress={() => removeModel(model)}
                          >
                            {t('Remove')}
                          </Button>
                        </div>
                      ))
                    )}
                  </CommunityGrantSection>
                  <div className="dialog-actions provider-form-actions">
                    {draft.id ? (
                      <Button
                        type="button"
                        variant="danger"
                        isDisabled={busy}
                        onPress={() => guard.request(() => setDeleting(settings.providers.find(row => row.id === draft.id)))}
                      >
                        {t('Delete provider')}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="tertiary"
                      isDisabled={busy || !dirty}
                      onPress={() => guard.request(() => select(current.current?.providers.find(row => row.id === draft.id) ?? current.current?.providers[0]))}
                    >
                      {t('Discard draft')}
                    </Button>
                    <Button type="submit" isDisabled={busy || Boolean(draft.id && !dirty)}>
                      {busy ? t('Saving…') : t('Save provider')}
                    </Button>
                  </div>
                </div>
              </form>
            ) : (
              <div className="panel settings-panel provider-empty">
                <div className="panel-top">
                  <div>
                    <h2>{t('Select a provider')}</h2>
                    <p>{t('Select a provider to edit its connection and models, or add a provider.')}</p>
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : null}
        {deleting ? (
          <CommunityDialog
            title={t('Delete provider: {name}', { name: deleting.name })}
            busy={busy}
            onClose={() => setDeleting(undefined)}
            footer={
              <>
                <Button variant="tertiary" isDisabled={busy} onPress={() => setDeleting(undefined)}>
                  {t('Cancel')}
                </Button>
                <Button
                  variant="danger"
                  isDisabled={busy}
                  onPress={() => {
                    void mutate({ revision: settings!.revision, action: 'delete-provider', providerId: deleting.id }, 'Provider deleted.').then(value => {
                      setDeleting(undefined)
                      if (value) {
                        if (value.providers[0]) select(value.providers[0])
                        else setDraft(undefined)
                      }
                    })
                  }}
                >
                  {t('Confirm deletion')}
                </Button>
              </>
            }
          >
            <p>{t('Existing conversations using these models must select another shared model. This action removes the provider configuration.')}</p>
          </CommunityDialog>
        ) : null}
        {guard.dialog}
      </section>
    </>
  )
}
