import { useState } from 'react'
import { Button } from '@heroui/react/button'
import type { PlatformCredentialDetail } from '../../src/domain/admin-contract'
import { createCredential, changeCredential } from './community-credential-api'
import CommunityDialog from './CommunityDialog'
import CommunityField from './CommunityField'
import { usePlatformLanguage } from './CommunityLanguage'
import CommunityMessage from './CommunityMessage'

type Operation = { action: 'create' } | { action: 'edit' | 'rotate' | 'delete' | 'detail'; current: PlatformCredentialDetail }
const titles = {
  create: 'New platform credential',
  edit: 'Edit platform credential',
  rotate: 'Rotate credential',
  delete: 'Delete credential',
  detail: 'Credential references',
} as const

export default function CommunityCredentialDialog({
  operation,
  onClose,
  onSaved,
}: {
  operation: Operation
  onClose: () => void
  onSaved: (result: PlatformCredentialDetail) => void
}) {
  const { t, errorText } = usePlatformLanguage()
  const current = operation.action === 'create' ? undefined : operation.current
  const [name, setName] = useState(current?.name ?? '')
  const [notes, setNotes] = useState(current?.notes ?? '')
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const { action } = operation
  const metadata = action === 'create' || action === 'edit'
  const needsValue = action === 'create' || action === 'rotate'
  const referenced = action === 'delete' && Boolean(current?.referenceCount)
  const save = async () => {
    setBusy(true)
    setError(undefined)
    try {
      if (operation.action === 'create') onSaved(await createCredential({ name, notes, secret }))
      else if (operation.action !== 'detail') {
        const { id, revision } = operation.current
        const change =
          operation.action === 'edit'
            ? { action: 'edit' as const, revision, name, notes }
            : operation.action === 'rotate'
              ? { action: 'rotate' as const, revision, secret }
              : { action: 'delete' as const, revision }
        onSaved(await changeCredential(id, change))
      }
    } catch (failure) {
      setError(failure)
    } finally {
      setBusy(false)
    }
  }
  return (
    <CommunityDialog
      title={t(titles[action])}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="tertiary" isDisabled={busy} onPress={onClose}>
            {t('Close')}
          </Button>
          {action !== 'detail' && (
            <Button
              type="button"
              variant={action === 'delete' ? 'danger' : 'primary'}
              isDisabled={busy || referenced || (metadata && !name.trim()) || (needsValue && !secret)}
              onPress={() => void save()}
            >
              {t(action === 'delete' ? 'Delete credential' : 'Save changes')}
            </Button>
          )}
        </>
      }
    >
      {error !== undefined && <CommunityMessage role="alert" status="danger" title={errorText(error)} />}
      {current && !metadata && (
        <p>
          <strong>{current.name}</strong> · ••••{current.suffix}
        </p>
      )}
      {metadata && (
        <>
          <CommunityField label={t('Credential name')} value={name} onChange={setName} required disabled={busy} />
          <CommunityField label={t('Credential notes')} value={notes} onChange={setNotes} disabled={busy} />
        </>
      )}
      {needsValue && (
        <CommunityField
          label={t('Credential value')}
          type="password"
          autoComplete="new-password"
          value={secret}
          onChange={setSecret}
          required
          disabled={busy}
        />
      )}
      {current && !metadata && (
        <section>
          <h3>{t('Credential references')}</h3>
          {referenced && <p>{t('Remove these references before deleting this credential.')}</p>}
          {current.references.length ? (
            <ul>
              {current.references.map(ref => (
                <li key={JSON.stringify(ref)}>
                  {ref.ownerKind === 'platform-search' ? t('Platform web search') : [ref.ownerKind, ref.ownerName ?? ref.ownerKey].join(' / ')} · {ref.slotKey}
                </li>
              ))}
            </ul>
          ) : (
            <p>{t('No references')}</p>
          )}
        </section>
      )}
    </CommunityDialog>
  )
}
