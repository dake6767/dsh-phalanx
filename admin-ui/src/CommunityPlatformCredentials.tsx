import { useEffect, useState } from 'react'
import { Button } from '@heroui/react/button'
import type { PlatformCredentialDetail, PlatformCredentialSummary } from '../../src/domain/admin-contract'
import { credentialDetail, matchingCredentials, platformCredentials } from './community-credential-api'
import CommunityCredentialDialog from './CommunityCredentialDialog'
import CommunityField from './CommunityField'
import CommunityMessage from './CommunityMessage'
import { usePlatformLanguage } from './CommunityLanguage'

type Action = 'edit' | 'rotate' | 'delete' | 'detail'
export default function CommunityPlatformCredentials() {
  const { t, errorText, locale } = usePlatformLanguage()
  const [rows, setRows] = useState<PlatformCredentialSummary[]>()
  const [query, setQuery] = useState('')
  const [version, setVersion] = useState(0)
  const [error, setError] = useState<unknown>()
  const [loading, setLoading] = useState(false)
  const [dialog, setDialog] = useState<{ action: 'create' } | { action: Action; current: PlatformCredentialDetail }>()
  useEffect(() => {
    const controller = new AbortController()
    void platformCredentials(controller.signal)
      .then(setRows)
      .catch(failure => {
        if (!controller.signal.aborted) setError(failure)
      })
    return () => controller.abort()
  }, [version])
  const open = async (id: string, action: Action) => {
    setLoading(true)
    setError(undefined)
    try {
      setDialog({ action, current: await credentialDetail(id) })
    } catch (failure) {
      setError(failure)
    } finally {
      setLoading(false)
    }
  }
  const visible = matchingCredentials(rows ?? [], query)
  return (
    <div className="community-page">
      <section className="page-heading plugin-page-heading">
        <h1>{t('Platform credentials')}</h1>
        <Button variant="primary" className="primary-action" isDisabled={loading} onPress={() => setDialog({ action: 'create' })}>
          {t('New platform credential')}
        </Button>
      </section>
      {error !== undefined && <CommunityMessage role="alert" status="danger" title={errorText(error)} />}
      <section className="panel settings-panel-body">
        <CommunityField label={t('Search by name or notes')} value={query} onChange={setQuery} />
        {rows === undefined && error !== undefined ? null : rows === undefined ? (
          <p role="status">{t('Loading…')}</p>
        ) : !visible.length ? (
          <p>{t('No matching credentials')}</p>
        ) : (
          <ul className="credential-list">
            {visible.map(row => (
              <li key={row.id}>
                <div>
                  <strong>{row.name}</strong> <span>••••{row.suffix}</span>
                  {row.notes && <p>{row.notes}</p>}
                  <small>
                    {t('Last updated')} <time dateTime={row.updatedAt}>{new Date(row.updatedAt).toLocaleString(locale)}</time>
                  </small>
                </div>
                <div className="settings-panel-actions">
                  <Button variant="tertiary" isDisabled={loading} onPress={() => void open(row.id, 'detail')}>
                    {t('References ({count})', { count: row.referenceCount })}
                  </Button>
                  <Button variant="tertiary" isDisabled={loading} onPress={() => void open(row.id, 'edit')}>
                    {t('Edit platform credential')}
                  </Button>
                  <Button variant="tertiary" isDisabled={loading} onPress={() => void open(row.id, 'rotate')}>
                    {t('Rotate credential')}
                  </Button>
                  <Button variant="tertiary" isDisabled={loading} onPress={() => void open(row.id, 'delete')}>
                    {t('Delete credential')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      {dialog && (
        <CommunityCredentialDialog
          operation={dialog}
          onClose={() => setDialog(undefined)}
          onSaved={() => {
            setDialog(undefined)
            setVersion(n => n + 1)
          }}
        />
      )}
    </div>
  )
}
