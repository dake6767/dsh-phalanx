import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@heroui/react/button'
import type { PlatformCredentialSummary } from '../../src/domain/admin-contract'
import CommunitySelect from './CommunitySelect'
import CommunityField from './CommunityField'
import CommunityCredentialDialog from './CommunityCredentialDialog'
import CommunityMessage from './CommunityMessage'
import { usePlatformLanguage } from './CommunityLanguage'
import { matchingCredentials, platformCredentials } from './community-credential-api'

export type CredentialSelection = { mode: 'inline' | 'none' } | { mode: 'reference'; id: string }

export default function CommunityCredentialPicker({
  selection,
  onChange,
  disabled = false,
  allowNone = false,
  children,
}: {
  selection: CredentialSelection
  onChange: (selection: CredentialSelection) => void
  disabled?: boolean
  allowNone?: boolean
  children: ReactNode
}) {
  const { t, errorText } = usePlatformLanguage()
  const listRequest = useRef<AbortController | undefined>(undefined)
  const [listRevision, refreshList] = useState(0)
  const [rows, setRows] = useState<PlatformCredentialSummary[]>([])
  const [query, setQuery] = useState('')
  const [create, setCreate] = useState(false)
  const [error, setError] = useState<unknown>()
  useEffect(() => {
    if (selection.mode !== 'reference') return
    const controller = new AbortController()
    listRequest.current = controller
    setError(undefined)
    void platformCredentials(controller.signal)
      .then(result => {
        if (!controller.signal.aborted) setRows(result)
      })
      .catch(failure => {
        if (!controller.signal.aborted) setError(failure)
      })
    return () => controller.abort()
  }, [selection.mode, listRevision])
  return (
    <>
      <CommunitySelect
        label={t('Credential source')}
        disabled={disabled}
        value={selection.mode}
        options={[
          { id: 'inline', label: t('Enter inline') },
          { id: 'reference', label: t('Use platform credential') },
          ...(allowNone ? [{ id: 'none', label: t('No credential') }] : []),
        ]}
        onChange={mode => onChange(mode === 'reference' ? { mode, id: '' } : { mode: mode === 'none' ? 'none' : 'inline' })}
      />
      {selection.mode === 'inline' && children}
      {selection.mode === 'reference' && (
        <>
          {error !== undefined && <CommunityMessage role="alert" status="danger" title={errorText(error)} />}
          <CommunityField label={t('Search by name or notes')} value={query} onChange={setQuery} disabled={disabled} />
          <CommunitySelect
            label={t('Platform credential')}
            disabled={disabled}
            value={selection.id}
            options={matchingCredentials(rows, query).map(row => ({
              id: row.id,
              label: [row.name, row.notes, '••••' + row.suffix].filter(Boolean).join(' · '),
            }))}
            onChange={id => onChange({ mode: 'reference', id })}
          />
          <Button type="button" variant="tertiary" isDisabled={disabled} onPress={() => setCreate(true)}>
            {t('New platform credential')}
          </Button>
        </>
      )}
      {create && (
        <CommunityCredentialDialog
          operation={{ action: 'create' }}
          onClose={() => setCreate(false)}
          onSaved={row => {
            listRequest.current?.abort()
            refreshList(version => version + 1)
            setRows(previous => [...previous.filter(item => item.id !== row.id), row])
            setQuery('')
            setCreate(false)
            onChange({ mode: 'reference', id: row.id })
          }}
        />
      )}
    </>
  )
}
