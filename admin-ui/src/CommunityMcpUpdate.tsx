import CommunityCredentialPicker, { type CredentialSelection } from './CommunityCredentialPicker'
import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@heroui/react/button'
import type { CommunityMcpCatalogUpdatePreview, CommunityMcpSettings } from '../../src/domain/admin-contract'
import { communityMcpUpdatePreview, applyCommunityMcpUpdate } from './community-api'
import { usePlatformLanguage } from './CommunityLanguage'
import CommunityDialog from './CommunityDialog'
import CommunityField from './CommunityField'
import CommunityMessage from './CommunityMessage'
import { communityRequestId } from './community-request-id'

export default function CommunityMcpUpdate({
  service,
  onClose,
  onStarted,
}: {
  service: CommunityMcpSettings
  onClose: () => void
  onStarted: (rows: readonly CommunityMcpSettings[]) => void
}) {
  const { t, errorText } = usePlatformLanguage(),
    id = useId()
  const [preview, setPreview] = useState<CommunityMcpCatalogUpdatePreview>(),
    [credential, setCredential] = useState(''),
    [source, setSource] = useState<CredentialSelection>({ mode: 'inline' }),
    [error, setError] = useState<unknown>(),
    [busy, setBusy] = useState(false)
  const [requestId] = useState(communityRequestId),
    pending = useRef(false)
  useEffect(() => {
    const controller = new AbortController()
    void communityMcpUpdatePreview(service.name, controller.signal)
      .then(setPreview)
      .catch(failure => {
        if (!controller.signal.aborted) setError(failure)
      })
    return () => controller.abort()
  }, [service.name])
  const submit = async () => {
    if (!preview || pending.current || (source.mode === 'reference' ? !source.id : preview.credentialRequired && !credential.trim())) return
    pending.current = true
    setBusy(true)
    setError(undefined)
    try {
      const rows = await applyCommunityMcpUpdate({
        name: service.name,
        version: preview.version,
        requestId,
        ...(preview.contentHash ? { contentHash: preview.contentHash } : {}),
        ...(source.mode === 'reference' ? { credentialId: source.id } : source.mode === 'none' ? { credential: '' } : credential.trim() ? { credential } : {}),
      })
      setCredential('')
      onStarted(rows)
    } catch (failure) {
      setError(failure)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  const labels = { description: 'Description', url: 'Remote MCP address', run: 'Run location', headers: 'Request headers', query: 'Query parameters' } as const
  return (
    <CommunityDialog
      drawer
      title={t('Review catalog update')}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button variant="tertiary" isDisabled={busy} onPress={onClose}>
            {t('Cancel')}
          </Button>
          <Button
            type="submit"
            form={id}
            isDisabled={busy || !preview || (source.mode === 'reference' ? !source.id : preview.credentialRequired && !credential.trim())}
          >
            {t('Validate and update')}
          </Button>
        </>
      }
    >
      <p>{service.name}</p>
      <p>{t('The current service remains available while the platform prepares and tests the update.')}</p>
      <p>{t('Your name, access settings and member choices are preserved.')}</p>
      {error ? <CommunityMessage role="alert" status="danger" title={errorText(error)} /> : null}
      {!preview ? (
        <p role="status">{t('Loading…')}</p>
      ) : (
        <form
          id={id}
          className="upstream-editor"
          onSubmit={event => {
            event.preventDefault()
            void submit()
          }}
        >
          <p>{t('An update is available for this service.')}</p>
          {preview.changes.map(change => (
            <section className="page-stack" key={change.field}>
              <h3>{t(labels[change.field as keyof typeof labels])}</h3>
              <p>{t('Current configuration')}</p>
              <pre className="plugin-preparation-log">{change.before}</pre>
              <p>{t('Updated configuration')}</p>
              <pre className="plugin-preparation-log">{change.after}</pre>
            </section>
          ))}
          {preview.credentialRequired || preview.credentialOptional ? (
            <CommunityCredentialPicker
              disabled={busy}
              allowNone={Boolean(preview.credentialOptional)}
              selection={source}
              onChange={next => {
                setSource(next)
                setCredential('')
              }}
            >
              <CommunityField
                label={t('Platform credential')}
                type="password"
                value={credential}
                onChange={setCredential}
                required={preview.credentialRequired}
                disabled={busy}
                autoComplete="new-password"
                description={
                  preview.credentialWillBeDropped
                    ? t('The saved credential cannot be reused with the updated connection. Leave blank to continue without it.')
                    : preview.credentialOptional
                      ? t(service.credentialConfigured ? 'Leave blank to keep the saved credential.' : 'Leave blank to continue without a credential.')
                      : undefined
                }
              />
            </CommunityCredentialPicker>
          ) : null}
        </form>
      )}
    </CommunityDialog>
  )
}
