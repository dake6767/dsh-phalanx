import type { CommunityMemberInstanceRequest, CommunityMemberInstanceResult } from '../../src/domain/admin-contract'
import CommunityDialog from './CommunityDialog'
import { request } from './community-api'
import type { CommunityGroupView } from '../../src/domain/admin-contract'
import { communityGroups } from './community-api'
import CommunitySelect from './CommunitySelect'
import { communityGroupLabel } from './community-group-label'
import type { PlatformMessage } from '../../src/domain/platform-copy'
import { CommunityApiRequestError } from './community-api'
import { usePlatformLanguage } from './CommunityLanguage'
import { useEffect, useRef, useState, type ComponentProps } from 'react'
import type {
  CommunityAccountActionRequest,
  CommunityAccountView,
  CommunityAccountsPageData,
  CommunityManagementSession,
  CommunityEnvironmentBackup,
} from '../../src/domain/admin-contract'
import { actOnCommunityAccount, communityAccounts, resetCommunityEnvironment } from './community-api'
import CommunityAccountActionDialog from './CommunityAccountActionDialog'
import CommunityEnvironmentResetDialog from './CommunityEnvironmentResetDialog'
import CommunityAccountDrawer from './CommunityAccountDrawer'
import { Button } from '@heroui/react/button'
import { Avatar } from '@heroui/react/avatar'
import { Chip } from '@heroui/react/chip'
import { Dropdown } from '@heroui/react/dropdown'
import CommunityIcon from './CommunityIcon'
import { Label } from '@heroui/react/label'
import CommunityMessage from './CommunityMessage'

type AccountSelection = ComponentProps<typeof CommunityAccountActionDialog>['selection']

const avatarColors = ['accent', 'success', 'warning', 'danger'] as const
export default function CommunityAccountsPage({ session }: { session?: CommunityManagementSession }) {
  const { t, errorText } = usePlatformLanguage()
  const submitting = useRef(false)
  const [editing, setEditing] = useState<CommunityAccountView | 'new'>()
  const [groups, setGroups] = useState<readonly CommunityGroupView[]>([])
  const [groupFilter, setGroupFilter] = useState('all')
  const [accounts, setAccounts] = useState<CommunityAccountsPageData>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const [notice, setNotice] = useState<PlatformMessage>()
  const [selection, setSelection] = useState<AccountSelection>()
  const [resetSelection, setResetSelection] = useState<CommunityAccountView>()
  const [instanceSelection, setInstanceSelection] = useState<{ account: CommunityAccountView; action: 'start' | 'restart' }>()
  const [backup, setBackup] = useState<CommunityEnvironmentBackup>()
  const visibleAccounts = accounts?.items.filter(account => groupFilter === 'all' || account.groupId === groupFilter) ?? []
  const groupLabels = new Map(groups.map(group => [group.id, communityGroupLabel(group, t)]))
  const enabledAdmins = accounts?.items.filter(account => account.admin && !account.disabled).length ?? 0
  const choose = (account: CommunityAccountView, request: AccountSelection['request']) => {
    setError(undefined)
    setNotice(undefined)
    setSelection({ account, request })
  }
  useEffect(() => {
    const controller = new AbortController()
    void Promise.all([communityAccounts(controller.signal), communityGroups(controller.signal)])
      .then(([items, values]) => {
        setAccounts(items)
        setGroups(values)
      })
      .catch(failure => {
        if (!controller.signal.aborted) setError(failure)
      })
    return () => controller.abort()
  }, [])

  const confirm = async (input: CommunityAccountActionRequest) => {
    if (!selection || submitting.current) return
    submitting.current = true
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      const result = await actOnCommunityAccount(selection.account.username, input)
      if (selection.account.username === session?.username && (result.kind === 'deleted' || result.account.disabled || !result.account.admin)) {
        window.location.assign(result.kind === 'deleted' || result.account.disabled ? '/login' : '/')
        return
      }
      setSelection(undefined)
      setNotice(
        result.kind === 'deleted'
          ? { key: 'Account {username} deleted. User-space files were preserved.', params: { username: result.username } }
          : input.action === 'reset-password'
            ? { key: 'Password reset for {username}. All old logins are invalid.', params: { username: result.account.username } }
            : { key: 'Account {username} updated.', params: { username: result.account.username } },
      )
      setAccounts(await communityAccounts())
    } catch (failure) {
      setError(failure)
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }
  const resetEnvironment = async () => {
    if (!resetSelection || submitting.current) return
    submitting.current = true
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      const result = await resetCommunityEnvironment(resetSelection.username)
      setBackup(result.backup)
      if ('phase' in result) {
        setError(new CommunityApiRequestError(result.error, 503, result.code, result.params))
        return
      }
      setResetSelection(undefined)
      setNotice({
        key: 'DSH environment reset for {username}. Projects, chats and personal files were preserved. Space URL: {entry}',
        params: { username: result.username, entry: result.entry },
      })
      setAccounts(await communityAccounts())
    } catch (failure) {
      setError(failure)
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }
  const operateInstance = async (account: CommunityAccountView, action: 'start' | 'restart') => {
    if (submitting.current) return
    submitting.current = true
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      await request<CommunityMemberInstanceResult>(
        `/admin/api/accounts/${encodeURIComponent(account.username)}/instance`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action, confirmed: true, spaceId: account.spaceId } satisfies CommunityMemberInstanceRequest),
        },
        true,
      )
      setInstanceSelection(undefined)
      setNotice({ key: 'Instance operation completed.' })
    } catch (failure) {
      setError(failure)
    } finally {
      try {
        setAccounts(await communityAccounts())
      } catch (failure) {
        setError(failure)
      }
      submitting.current = false
      setBusy(false)
    }
  }
  return (
    <div className="community-page">
      <section className="page-heading accounts-title">
        <div>
          <h1>{t('Account management')}</h1>
          <p>{t('Manage accounts, access and user instances in one place.')}</p>
        </div>
        <Button
          className="primary-action"
          isDisabled={busy || !accounts}
          onPress={() => {
            setError(undefined)
            setEditing('new')
          }}
        >
          <CommunityIcon name="plus" size={16} />
          {t('Add account')}
        </Button>
      </section>
      {error !== undefined && !selection && !resetSelection && !instanceSelection && <CommunityMessage role="alert" status="danger" title={errorText(error)} />}
      {notice && <CommunityMessage role="status" status="success" title={t(notice.key, notice.params)} />}
      {backup && (
        <section className="panel" aria-label={t('Environment backup')}>
          <h2>{t('Environment backup')}</h2>
          <pre>{backup.location}</pre>
          <p>
            {backup.restoreInstructionsPath
              ? t('Stop the platform service and the target container, then follow {path}. Backups are retained until the deployer removes them explicitly.', {
                  path: backup.restoreInstructionsPath,
                })
              : backup.restoreInstructions}
          </p>
        </section>
      )}
      <div className="stat-grid" aria-label={t('Account overview')}>
        {(
          [
            [t('Total accounts'), accounts?.total, t('Accounts on this platform'), 'accounts', 'neutral'],
            [t('Enabled'), accounts?.items.filter(account => !account.disabled).length, t('Allowed to sign in'), 'check', 'mint'],
            [
              t('Running instances'),
              accounts?.items.filter(account => account.instance.state === 'ready').length,
              t('Instances ready for use'),
              'activity',
              'blue',
            ],
            [t('Disabled'), accounts?.items.filter(account => account.disabled).length, t('Sign-in access suspended'), 'alert', 'amber'],
          ] as const
        ).map(([label, value, note, icon, tone]) => (
          <section className={`metric-card ${tone}`} key={label} aria-label={label}>
            <div className="metric-top">
              <span>{label}</span>
              <span className="metric-icon">
                <CommunityIcon name={icon} size={20} />
              </span>
            </div>
            <strong>{value === undefined ? '—' : value}</strong>
            <div className="metric-note">
              <CommunityIcon name="downright" size={14} />
              {note}
            </div>
          </section>
        ))}
      </div>
      <section className="panel account-list account-panel" aria-label={t('Accounts')}>
        <div className="panel-top panel-filter-header">
          <div>
            <div className="panel-title-row">
              <h2>{t('All accounts')}</h2>
              <span className="panel-item-count">
                {t(visibleAccounts.length === 1 ? '{count} account' : '{count} accounts', { count: accounts ? visibleAccounts.length : '—' })}
              </span>
            </div>
            <p>{t('Account roles and access are managed separately.')}</p>
          </div>
          <CommunitySelect
            className="panel-filter"
            hideLabel
            label={t('Filter by group')}
            value={groupFilter}
            onChange={setGroupFilter}
            options={[{ id: 'all', label: t('All groups') }, ...groups.map(group => ({ id: group.id, label: communityGroupLabel(group, t) }))]}
          />
        </div>
        {!accounts ? (
          <p className="table-empty" role="status">
            {t('Loading accounts…')}
          </p>
        ) : (
          <div className="table-root table-root--secondary group-table">
            <div className="table__scroll-container" tabIndex={0} aria-label={t('Scrollable account table')}>
              <table className="table__content accounts-table">
                <thead className="table__header">
                  <tr>
                    {(['Account', 'Group', 'Account status', 'Instance status', 'Actions'] as const).map(column => (
                      <th key={column} className="table__column">
                        {t(column)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="table__body">
                  {visibleAccounts.map(account => {
                    const lastAdmin = account.admin && !account.disabled && enabledAdmins === 1
                    return (
                      <tr key={account.username} className="table__row">
                        <td className="table__cell">
                          <div className="person-cell">
                            <Avatar size="sm" variant="soft" color={avatarColors[account.username.charCodeAt(0) % avatarColors.length]} aria-hidden="true">
                              <Avatar.Fallback>{account.username.slice(0, 1).toUpperCase()}</Avatar.Fallback>
                            </Avatar>
                            <div>
                              <div className="person-name">
                                <strong>{account.username}</strong>
                                {!account.hasLocalPassword && <span>{t('No local password')}</span>}
                                {account.admin ? (
                                  <Chip size="sm" variant="soft" color="accent">
                                    {t('Admin')}
                                  </Chip>
                                ) : null}
                              </div>
                              <span>{account.email || t('No email')}</span>
                            </div>
                          </div>
                        </td>
                        <td className="table__cell">{groupLabels.get(account.groupId) ?? '—'}</td>
                        <td className="table__cell">
                          <span className={`account-state ${account.disabled ? 'is-disabled' : 'is-enabled'}`}>
                            <span aria-hidden="true" />
                            {account.disabled ? t('Disabled') : t('Enabled')}
                          </span>
                        </td>
                        <td className="table__cell">
                          <span className={`instance-state state-${account.instance.state}`}>
                            <span aria-hidden="true" />
                            {t(account.instance.state)}
                          </span>
                          {account.instance.resourcePending && <p className="resource-pending">{t('Limits pending')}</p>}
                        </td>
                        <td className="table__cell">
                          <div className="account-actions">
                            <Button
                              variant="secondary"
                              size="sm"
                              isDisabled={busy}
                              aria-label={t('Edit {username}', { username: account.username })}
                              onPress={() => {
                                setError(undefined)
                                setEditing(account)
                              }}
                            >
                              <CommunityIcon name="edit" size={14} />
                              {t('Edit')}
                            </Button>
                            <Dropdown>
                              <Button size="sm" variant="ghost" isDisabled={busy} aria-label={t('More actions for {username}', { username: account.username })}>
                                <CommunityIcon name="more" size={16} />
                              </Button>
                              <Dropdown.Popover>
                                <Dropdown.Menu
                                  aria-label={t('Actions for {username}', { username: account.username })}
                                  onAction={key => {
                                    if (key === 'switch-dsh')
                                      window.location.assign(
                                        `/login?member=${encodeURIComponent(account.username)}&space=${encodeURIComponent(account.spaceId)}`,
                                      )
                                    else if (key === 'instance') {
                                      setError(undefined)
                                      setNotice(undefined)
                                      if (account.instance.state === 'ready') setInstanceSelection({ account, action: 'restart' })
                                      else void operateInstance(account, 'start')
                                    } else if (key === 'disabled') choose(account, { action: 'set-disabled', disabled: !account.disabled })
                                    else if (key === 'password') choose(account, { action: 'reset-password', password: '' })
                                    else if (key === 'role') choose(account, { action: 'set-admin', admin: !account.admin })
                                    else if (key === 'delete') choose(account, { action: 'delete' })
                                    else if (key === 'environment') {
                                      setError(undefined)
                                      setNotice(undefined)
                                      setBackup(undefined)
                                      setResetSelection(account)
                                    }
                                  }}
                                >
                                  {account.hasLocalPassword && (
                                    <Dropdown.Item id="switch-dsh" isDisabled={account.disabled} textValue={t('Switch to this member’s DSH')}>
                                      <Label>{t('Switch to this member’s DSH')}</Label>
                                    </Dropdown.Item>
                                  )}
                                  <Dropdown.Item
                                    id="disabled"
                                    isDisabled={lastAdmin}
                                    textValue={t(account.disabled ? 'Enable {username}' : 'Disable {username}', { username: account.username })}
                                  >
                                    <Label>{t(account.disabled ? 'Enable {username}' : 'Disable {username}', { username: account.username })}</Label>
                                  </Dropdown.Item>
                                  <Dropdown.Item
                                    id="password"
                                    textValue={t(account.hasLocalPassword ? 'Reset password for {username}' : 'Set local password for {username}', {
                                      username: account.username,
                                    })}
                                  >
                                    <Label>
                                      {t(account.hasLocalPassword ? 'Reset password for {username}' : 'Set local password for {username}', {
                                        username: account.username,
                                      })}
                                    </Label>
                                  </Dropdown.Item>
                                  <Dropdown.Item
                                    id="role"
                                    isDisabled={lastAdmin}
                                    textValue={
                                      account.admin
                                        ? t('Remove administrator role from {username}', { username: account.username })
                                        : t('Make {username} an administrator', { username: account.username })
                                    }
                                  >
                                    <Label>
                                      {account.admin
                                        ? t('Remove administrator role from {username}', { username: account.username })
                                        : t('Make {username} an administrator', { username: account.username })}
                                    </Label>
                                  </Dropdown.Item>
                                  <Dropdown.Item
                                    id="instance"
                                    isDisabled={account.disabled || !['ready', 'stopped'].includes(account.instance.state)}
                                    textValue={t(account.instance.state === 'ready' ? 'Restart instance' : 'Start instance')}
                                  >
                                    <Label>{t(account.instance.state === 'ready' ? 'Restart instance' : 'Start instance')}</Label>
                                  </Dropdown.Item>
                                  <Dropdown.Item
                                    id="environment"
                                    isDisabled={account.disabled}
                                    textValue={t('Reset DSH environment for {username}', { username: account.username })}
                                  >
                                    <Label>{t('Reset DSH environment for {username}', { username: account.username })}</Label>
                                  </Dropdown.Item>
                                  <Dropdown.Item
                                    id="delete"
                                    isDisabled={lastAdmin}
                                    variant="danger"
                                    textValue={t('Delete {username}', { username: account.username })}
                                  >
                                    <Label>{t('Delete {username}', { username: account.username })}</Label>
                                  </Dropdown.Item>
                                </Dropdown.Menu>
                              </Dropdown.Popover>
                            </Dropdown>
                          </div>
                          {lastAdmin ? <p className="protected-admin">{t('Last enabled administrator')}</p> : null}
                        </td>
                      </tr>
                    )
                  })}
                  {visibleAccounts.length === 0 && (
                    <tr className="table__row">
                      <td colSpan={6} className="table__cell table-empty">
                        {t('No accounts to display.')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
        {accounts && (
          <div className="account-list-footer panel-footer">
            {t(visibleAccounts.length === 1 ? '{count} account' : '{count} accounts', { count: visibleAccounts.length })}
            <span>{t('Each account has an independent user space.')}</span>
          </div>
        )}
      </section>
      {session?.modelState === 'unconfigured' && (
        <div className="account-model-notice">
          <CommunityMessage status="accent" title={t('Shared models are not configured.')}>
            {t('Member workspaces and terminals remain available.')}
          </CommunityMessage>
        </div>
      )}
      {editing ? (
        <CommunityAccountDrawer
          account={editing}
          groups={groups}
          onClose={() => setEditing(undefined)}
          onResourcesChanged={() => {
            void communityAccounts().then(setAccounts).catch(setError)
          }}
          onSaved={(saved, created, close = true) => {
            setAccounts(previous => {
              if (!previous) return previous
              const items = created
                ? [...previous.items, saved].sort((a, b) => a.username.localeCompare(b.username))
                : previous.items.map(row => (row.username === saved.username ? saved : row))
              return { ...previous, items, total: items.length }
            })
            setEditing(close ? undefined : saved)
            setNotice(
              created
                ? { key: 'Account {username} created.', params: { username: saved.username } }
                : {
                    key:
                      editing !== 'new' && saved.groupId !== editing.groupId
                        ? 'Account updated. Managed plugin changes take effect after the next restart.'
                        : 'Account {username} updated.',
                    params: { username: saved.username },
                  },
            )
          }}
        />
      ) : null}
      {instanceSelection && (
        <CommunityDialog
          title={t('Restart instance')}
          busy={busy}
          onClose={() => {
            setInstanceSelection(undefined)
            setError(undefined)
          }}
          footer={
            <>
              <Button
                variant="tertiary"
                isDisabled={busy}
                onPress={() => {
                  setInstanceSelection(undefined)
                  setError(undefined)
                }}
              >
                {t('Cancel')}
              </Button>
              <Button
                isDisabled={busy}
                onPress={() => {
                  void operateInstance(instanceSelection.account, instanceSelection.action)
                }}
              >
                {t('Restart instance')}
              </Button>
            </>
          }
        >
          <p>{instanceSelection.account.username}</p>
          <p>{t('Running tasks and terminal commands will be interrupted. Other members keep working.')}</p>
          <p>{t('Configuration, plugins and persistent files are preserved.')}</p>
          {error !== undefined && <CommunityMessage role="alert" status="danger" title={errorText(error)} />}
        </CommunityDialog>
      )}
      {resetSelection && (
        <CommunityEnvironmentResetDialog
          account={resetSelection}
          busy={busy}
          error={error}
          onCancel={() => {
            setResetSelection(undefined)
            setError(undefined)
          }}
          onConfirm={resetEnvironment}
        />
      )}
      {selection && (
        <CommunityAccountActionDialog
          selection={selection}
          groups={groups}
          busy={busy}
          error={error}
          onCancel={() => {
            setSelection(undefined)
            setError(undefined)
          }}
          onConfirm={confirm}
        />
      )}
    </div>
  )
}
