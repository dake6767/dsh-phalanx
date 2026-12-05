import { mcpTemplateCredentialNames } from '../../src/domain/mcp-protocol'
import { useState } from 'react'
import { Button } from '@heroui/react/button'
import { Chip } from '@heroui/react/chip'
import type { CommunityMcpInput, CommunityMcpSettings } from '../../src/domain/admin-contract'
import { usePlatformLanguage } from './CommunityLanguage'
import CommunityCredentialPicker, { type CredentialSelection } from './CommunityCredentialPicker'
import CommunityField from './CommunityField'
import { McpEditorSection } from './CommunityMcpFields'

export function useMcpCredentialDraft(settings: CommunityMcpSettings | undefined, draft: CommunityMcpInput, seed?: CommunityMcpInput) {
  const [credential, setCredential] = useState(seed?.credential ?? '')
  const [credentials, setCredentials] = useState<Record<string, string>>({ ...seed?.credentials })
  const [sources, setSources] = useState<Record<string, CredentialSelection>>({})
  const source = (name: string): CredentialSelection => {
    const id = name ? settings?.credentials[name]?.credentialId : settings?.credential.credentialId
    return Object.hasOwn(sources, name) ? sources[name]! : id ? { mode: 'reference', id } : { mode: 'inline' }
  }
  const select = (name: string, selection: CredentialSelection) => {
    setSources({ ...sources, [name]: selection })
    if (name) setCredentials({ ...credentials, [name]: '' })
    else setCredential('')
  }
  const toggle = (name: string) => {
    if (source(name).mode !== 'none') return select(name, { mode: 'none' })
    const next = { ...sources }
    delete next[name]
    setSources(next)
  }
  const credentialInput = () => {
    const credentialIds: Record<string, string> = {}
    const removed = new Set<string>()
    for (const [name, selection] of Object.entries(sources)) {
      if (!name) continue
      if (selection.mode === 'reference') credentialIds[name] = selection.id
      if (selection.mode === 'none') removed.add(name)
    }
    const primary = source('')
    return {
      credentials,
      credentialIds,
      removeCredentials: [...removed],
      ...(primary.mode === 'none' ? { clearCredential: true } : primary.mode === 'reference' ? { credentialId: primary.id } : credential ? { credential } : {}),
    }
  }
  const valid = Object.entries(sources).every(([name, selection]) =>
    selection.mode === 'reference'
      ? Boolean(selection.id)
      : selection.mode === 'none' ||
        !(name ? settings?.credentials[name]?.credentialId : settings?.credential.credentialId) ||
        Boolean(name ? credentials[name] : credential),
  )
  const reset = () => {
    setCredentials({})
    setSources({})
    setCredential('')
  }
  const dirty = Object.keys(sources).length > 0 || Object.keys(credentials).length > 0 || credential !== ''
  return {
    valid,
    dirty,
    reset,
    credentialInput,
    fields: { settings, draft, source, select, toggle, credential, setCredential, credentials, setCredentials },
  }
}

export function McpCredentialFields({ fields, busy }: { fields: ReturnType<typeof useMcpCredentialDraft>['fields']; busy: boolean }) {
  const { t } = usePlatformLanguage()
  const { settings, draft, source, select, toggle, credential, setCredential, credentials, setCredentials } = fields
  const clearCredential = source('').mode === 'none'
  return !settings?.catalog || settings.catalogCredentialSlot ? (
    <McpEditorSection title={t('Platform credential')}>
      <p className="upstream-editor-description">{t('Credentials stay on the platform. Address and header changes apply to the next request.')}</p>
      <Chip size="sm" variant="soft">
        {t(settings?.credentialConfigured ? 'Credential configured' : 'Credential not configured')}
        {settings?.credential.last4 ? ` ••••${settings.credential.last4}` : ''}
      </Chip>
      <CommunityCredentialPicker selection={source('')} onChange={selection => select('', selection)} allowNone disabled={busy}>
        <CommunityField
          label={t('Platform credential')}
          type="password"
          value={credential}
          onChange={setCredential}
          disabled={busy}
          autoComplete="new-password"
          description={t(settings?.credentialConfigured ? 'Leave blank to keep the saved credential.' : 'Enter the credential used by this upstream.')}
        />
      </CommunityCredentialPicker>
      {settings?.credentialConfigured ? (
        <Button variant="secondary" isDisabled={busy} onPress={() => toggle('')}>
          {t(clearCredential ? 'Keep saved credential' : 'Clear saved credential')}
        </Button>
      ) : null}
      {clearCredential ? <p role="status">{t('The credential will be cleared when you save.')}</p> : null}
      {Array.from(
        new Set([
          ...(settings?.credentialNames ?? []),
          ...Object.keys(credentials),
          ...mcpTemplateCredentialNames([...(draft.headers ?? []), ...(draft.query ?? []), ...(draft.run?.env ?? [])]),
        ]),
      ).map(name => (
        <div key={name}>
          <CommunityCredentialPicker selection={source(name)} onChange={selection => select(name, selection)} allowNone disabled={busy}>
            <CommunityField
              key={name}
              label={t('Platform credential {name}', { name })}
              type="password"
              value={Object.hasOwn(credentials, name) ? credentials[name]! : ''}
              disabled={busy}
              onChange={value => setCredentials({ ...credentials, [name]: value })}
              placeholder={settings?.credentials[name]?.configured ? `••••${settings.credentials[name].last4}` : undefined}
              description={t('Leave blank to keep the saved credential.')}
            />
          </CommunityCredentialPicker>
          <Button variant="secondary" isDisabled={busy} onPress={() => toggle(name)}>
            {t(source(name).mode === 'none' ? 'Keep saved credential' : 'Clear saved credential')}
          </Button>
        </div>
      ))}
      {draft.run?.location === 'member' ? (
        <p>{t('Member container run cannot use platform credentials. Clear credentials and their templates first.')}</p>
      ) : null}
    </McpEditorSection>
  ) : (
    <p>{t('No credential required')}</p>
  )
}
