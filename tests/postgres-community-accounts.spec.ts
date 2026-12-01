import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { PlatformDatabase } from '../src/adapters/platform-database.js'
import { FilePlatformSecrets } from '../src/adapters/platform-secrets.js'
import { PostgresCommunityAccountStore } from '../src/adapters/postgres-community-accounts.js'
import { postgresConnection } from './support/postgres.js'

async function fixture(
  check: (writer: PostgresCommunityAccountStore, reader: PostgresCommunityAccountStore, first: PlatformDatabase, second: PlatformDatabase) => Promise<void>,
): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'postgres-accounts-')),
    masterKeyPath = join(root, 'master.key')
  const secrets = FilePlatformSecrets.create(masterKeyPath),
    security = { masterKeyPath, registry: secrets.registry() }
  secrets.close()
  const connection = postgresConnection(),
    first = new PlatformDatabase(connection, security),
    second = new PlatformDatabase(connection, security)
  try {
    await first.initialize()
    await second.initialize()
    await check(new PostgresCommunityAccountStore(first), new PostgresCommunityAccountStore(second), first, second)
  } finally {
    await Promise.all([first.close(), second.close()])
    rmSync(root, { recursive: true, force: true })
  }
}

it('persists the first administrator and completed bootstrap for another PostgreSQL connection', async () => {
  await fixture(async (writer, reader) => {
    expect(await reader.bootstrapComplete()).toBe(false)
    await writer.createFirstAdmin({ username: 'admin', email: 'admin@example.test', password: 'password' })
    expect(await reader.get('admin')).toMatchObject({
      username: 'admin',
      email: 'admin@example.test',
      admin: true,
      disabled: false,
      sessionEpoch: 0,
      groupId: 'admin',
    })
    expect(await reader.bootstrapComplete()).toBe(true)
  })
})

it('allocates opaque directories for every new account and preserves existing mappings', async () => {
  await fixture(async (writer, reader, database) => {
    const admin = await writer.createFirstAdmin({ username: 'admin', email: '', password: 'password' })
    const member = await writer.create({ username: 'member', email: '', password: 'password' })
    expect(await reader.getSpace('admin')).toEqual({ spaceId: admin.spaceId, storageKey: `_spaces/${admin.spaceId}` })
    expect(await reader.getSpace('member')).toEqual({ spaceId: member.spaceId, storageKey: `_spaces/${member.spaceId}` })
    // A persisted pre-upgrade mapping remains authoritative.
    await database.query("UPDATE dsh_phalanx.accounts SET storage_key='member' WHERE username='member'")
    await writer.resetPassword('member', 'replacement-password')
    expect(await reader.getSpace('member')).toEqual({ spaceId: member.spaceId, storageKey: 'member' })
    await writer.delete('member')
    await expect(writer.create({ username: 'member' })).rejects.toMatchObject({ code: 'username-in-use' })
    const recreated = await writer.create({ username: 'successor', email: '', password: 'password' })
    expect(recreated.spaceId).not.toBe(member.spaceId)
    expect(await reader.getSpace('successor')).toEqual({ spaceId: recreated.spaceId, storageKey: `_spaces/${recreated.spaceId}` })
  })
})

it('keeps existing memberships when the default group changes and assigns future members to the new default', async () => {
  await fixture(async (writer, reader) => {
    const first = await writer.create({ username: 'first', email: '', password: 'password' })
    const group = await writer.createGroup('Research')
    await writer.setDefaultGroup(group.id)
    const second = await writer.create({ username: 'second', email: '', password: 'password' })
    expect((await reader.get('first'))?.groupId).toBe(first.groupId)
    expect(second.groupId).toBe(group.id)
    expect(await reader.listGroups()).toEqual(expect.arrayContaining([{ ...group, isDefault: true, memberCount: 1 }]))
    expect((await reader.listGroups()).filter(row => row.isDefault)).toHaveLength(1)
  })
})

it('changes passwords and revokes old epochs on disable without restoring them on enable', async () => {
  await fixture(async (writer, reader) => {
    await writer.createFirstAdmin({ username: 'admin', email: '', password: 'password' })
    await writer.create({ username: 'member', email: '', password: 'initial-password' })
    expect(await reader.authenticate('MEMBER', 'initial-password')).toMatchObject({ username: 'member', sessionEpoch: 0 })
    await writer.resetPassword('MEMBER', 'replacement-password')
    expect(await reader.authenticate('member', 'initial-password')).toBeUndefined()
    expect(await reader.authenticate('member', 'replacement-password')).toMatchObject({ sessionEpoch: 1 })
    await writer.setDisabled('MEMBER', true)
    expect(await reader.authenticate('member', 'replacement-password')).toBeUndefined()
    expect(await reader.getState('member')).toMatchObject({ disabled: true, sessionEpoch: 2 })
    await writer.setDisabled('member', false)
    expect(await reader.authenticate('member', 'replacement-password')).toMatchObject({ disabled: false, sessionEpoch: 2 })
    expect(await reader.authenticate('absent', 'replacement-password')).toBeUndefined()
  })
})

it('keeps one enabled administrator when separate connections demote the final two concurrently', async () => {
  await fixture(async (writer, reader) => {
    await writer.createFirstAdmin({ username: 'admin', email: '', password: 'password' })
    await writer.create({ username: 'other', email: '', password: 'password' })
    await writer.setAdmin('other', true)
    const outcomes = await Promise.allSettled([writer.setAdmin('admin', false, 'default'), reader.setAdmin('other', false, 'default')])
    expect(outcomes.filter(row => row.status === 'fulfilled')).toHaveLength(1)
    expect(outcomes.find(row => row.status === 'rejected')).toMatchObject({ reason: { code: 'last-admin-required' } })
    expect((await reader.list()).filter(row => row.admin && !row.disabled)).toHaveLength(1)
  })
})

it('refuses a login whose initial PostgreSQL snapshot predates a completed disable', async () => {
  await fixture(async (writer, reader, first, second) => {
    await writer.createFirstAdmin({ username: 'admin', email: '', password: 'password' })
    await writer.create({ username: 'member', email: '', password: 'password' })
    // Hold only the first account SELECT after its statement snapshot was taken.
    // The real concurrent writer remains free to commit; no scrypt duration is assumed.
    await first.query(`CREATE SEQUENCE dsh_phalanx.login_reads;
      CREATE FUNCTION dsh_phalanx.pause_first_login_read() RETURNS boolean LANGUAGE plpgsql AS $$
        BEGIN IF nextval('dsh_phalanx.login_reads')=1 THEN PERFORM pg_advisory_xact_lock(1685282999); END IF; RETURN true; END $$;
      ALTER TABLE dsh_phalanx.accounts RENAME TO stored_accounts;
      CREATE VIEW dsh_phalanx.accounts AS SELECT * FROM dsh_phalanx.stored_accounts WHERE dsh_phalanx.pause_first_login_read();`)
    let entered!: () => void, release!: () => void
    const began = new Promise<void>(resolve => {
        entered = resolve
      }),
      gate = new Promise<void>(resolve => {
        release = resolve
      })
    const holder = first.transaction(async sql => {
      await sql.query('SELECT pg_advisory_xact_lock(1685282999)')
      entered()
      await gate
    })
    await began
    const signingIn = reader.authenticate('member', 'password')
    try {
      await expect
        .poll(async () =>
          Number(
            (
              await second.query<{ waiting: string }>(
                "SELECT count(*) AS waiting FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'",
              )
            )[0]!.waiting,
          ),
        )
        .toBeGreaterThan(0)
      await writer.setDisabled('member', true)
      release()
      await holder
      expect(await signingIn).toBeUndefined()
      expect(await reader.getState('member')).toMatchObject({ disabled: true, sessionEpoch: 1 })
    } finally {
      release()
      await Promise.allSettled([holder, signingIn])
      await first.query(
        'DROP VIEW dsh_phalanx.accounts; ALTER TABLE dsh_phalanx.stored_accounts RENAME TO accounts; DROP FUNCTION dsh_phalanx.pause_first_login_read(); DROP SEQUENCE dsh_phalanx.login_reads',
      )
    }
  })
})

it('waits for a concurrent PostgreSQL account mutation and refuses registration against the resulting disabled state', async () => {
  await fixture(async (writer, reader, first, second) => {
    await writer.create({ username: 'member', email: '', password: 'password' })
    let entered!: () => void,
      release!: () => void,
      registered = false
    const began = new Promise<void>(resolve => {
        entered = resolve
      }),
      gate = new Promise<void>(resolve => {
        release = resolve
      })
    const mutation = first.transaction(async sql => {
      await sql.query("UPDATE dsh_phalanx.accounts SET disabled=true,session_epoch=1 WHERE username='member'")
      entered()
      await gate
    })
    await began
    try {
      const admission = reader.withCurrentState('member', account => {
        if (!account || account.disabled) throw Error('Member admission refused')
        registered = true
      })
      const refused = expect(admission).rejects.toThrow('Member admission refused')
      try {
        await expect
          .poll(async () =>
            Number(
              (
                await second.query<{ waiting: string }>(
                  "SELECT count(*) AS waiting FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'",
                )
              )[0]!.waiting,
            ),
          )
          .toBeGreaterThan(0)
        release()
        await Promise.all([mutation, refused])
        expect(registered).toBe(false)
        expect(await reader.getState('member')).toMatchObject({ disabled: true, sessionEpoch: 1 })
      } finally {
        release()
        await Promise.allSettled([mutation, admission])
      }
    } finally {
      release()
      await mutation
    }
  })
})

it('reclaims registrations in reverse order when PostgreSQL itself rejects the final COMMIT', async () => {
  await fixture(async (writer, reader, database) => {
    await writer.create({ username: 'member', email: '', password: 'password' })
    // A real deferred foreign-key failure is injected by the read fixture. No fake database or async registration callback.
    await database.query(`CREATE TABLE dsh_phalanx.commit_parents(id integer PRIMARY KEY);
      CREATE TABLE dsh_phalanx.commit_children(id integer REFERENCES dsh_phalanx.commit_parents(id) DEFERRABLE INITIALLY DEFERRED);
      CREATE FUNCTION dsh_phalanx.defer_account_commit_failure() RETURNS boolean LANGUAGE plpgsql AS $$
        BEGIN INSERT INTO dsh_phalanx.commit_children VALUES(42); RETURN true; END $$;
      ALTER TABLE dsh_phalanx.accounts RENAME TO stored_accounts;
      CREATE VIEW dsh_phalanx.accounts AS SELECT * FROM dsh_phalanx.stored_accounts WHERE dsh_phalanx.defer_account_commit_failure();`)
    const connections = new Set<number>(),
      released: number[] = []
    const failure = await reader
      .withCurrentState('member', (account, onAbort) => {
        if (!account || account.disabled) throw Error('Fixture account unavailable')
        onAbort(() => {
          connections.delete(1)
          released.push(1)
        })
        connections.add(1)
        onAbort(() => {
          connections.delete(2)
          released.push(2)
        })
        connections.add(2)
      })
      .then(
        () => undefined,
        error => error as unknown,
      )
    expect(connections.size).toBe(0)
    expect(released).toEqual([2, 1])
    expect(failure).toMatchObject({ code: 'query-failed', sqlState: '23503', message: 'Platform database operation failed; check its connection and schema' })
    await database.query('DROP VIEW dsh_phalanx.accounts; ALTER TABLE dsh_phalanx.stored_accounts RENAME TO accounts')
    expect(await reader.getState('member')).toMatchObject({ disabled: false, sessionEpoch: 0 })
  })
})

it('opens members without a local password and reserves retired names across account creation paths', async () => {
  await fixture(async (writer, reader) => {
    const admin = await writer.createFirstAdmin({ username: 'admin', email: '', password: 'existing' })
    const draft = { username: 'first-draft', email: 'first@example.test', password: 'first' }
    const saving = writer.create(draft)
    Object.assign(draft, { username: 'second-draft', email: 'second@example.test', password: 'second' })
    expect(await saving).toMatchObject({ username: 'first-draft', email: 'first@example.test', hasLocalPassword: true })
    expect(await reader.authenticate('first-draft', 'first')).toBeDefined()
    const external = await writer.create({ username: 'guest' })
    expect(admin.hasLocalPassword).toBe(true)
    expect(external).toMatchObject({ username: 'guest', hasLocalPassword: false, groupId: 'default', email: '' })
    expect(external).not.toHaveProperty('password_hash')
    expect(await reader.authenticate('guest', '')).toBeUndefined()
    expect(await reader.authenticate('guest', 'incorrect')).toBeUndefined()
    await writer.resetPassword('guest', 'initial')
    expect(await reader.authenticate('guest', 'initial')).toMatchObject({ hasLocalPassword: true, sessionEpoch: external.sessionEpoch + 1 })
    await writer.delete('guest')
    for (const input of [{ username: 'guest' }, { username: 'guest', email: '', password: 'new' }])
      await expect(writer.create(input)).rejects.toMatchObject({ code: 'username-in-use' })
    await expect(writer.create({ username: 'bad-email', email: 'not-an-address' })).rejects.toMatchObject({ code: 'email-invalid' })
    await expect(writer.create({ username: 'bad-group', groupId: 'admin' })).rejects.toMatchObject({ code: 'group-role-conflict' })
    const group = await writer.createGroup('Project')
    await writer.setDefaultGroup(group.id)
    expect(await writer.create({ username: 'future' })).toMatchObject({ groupId: group.id, hasLocalPassword: false })
    expect(await reader.authenticate('admin', 'existing')).toMatchObject({ spaceId: admin.spaceId, hasLocalPassword: true })
  })
})

it('publishes the committed account and group and suppresses events on a deferred commit failure', async () => {
  await fixture(async (writer, reader, sql) => {
    const events: string[] = []
    const observed = new Promise<void>(resolve =>
      writer.onCreated(async account => {
        const stored = await reader.get(account.username)
        events.push(stored?.spaceId === account.spaceId ? stored.groupId : 'missing')
        resolve()
      }),
    )
    const warn = vi.spyOn(console, 'warn')
    const unsubscribe = writer.onCreated(() => {
      throw Error('Observer unavailable')
    })
    await writer.create({ username: 'committed' })
    await observed
    expect(events).toEqual(['default'])
    expect(warn).toHaveBeenCalledWith('Account creation listener failed')
    warn.mockRestore()
    unsubscribe()
    await sql.query(`CREATE TABLE dsh_phalanx.account_event_fixture(id text PRIMARY KEY);
      ALTER TABLE dsh_phalanx.accounts ADD CONSTRAINT account_event_fixture_fk FOREIGN KEY(username)
      REFERENCES dsh_phalanx.account_event_fixture(id) DEFERRABLE INITIALLY DEFERRED NOT VALID`)
    await expect(writer.create({ username: 'rolledback' })).rejects.toMatchObject({ sqlState: '23503' })
    expect(await reader.get('rolledback')).toBeUndefined()
    expect(events).toEqual(['default'])
  })
})

it('finishes an admitted creation notification before the account store stops', async () => {
  await fixture(async writer => {
    let enter!: () => void, release!: () => void
    const entered = new Promise<void>(resolve => {
      enter = resolve
    })
    const allowed = new Promise<void>(resolve => {
      release = resolve
    })
    const order: string[] = []
    writer.onCreated(async () => {
      enter()
      await allowed
      order.push('delivered')
    })
    await writer.create({ username: 'last-member' })
    await entered
    const stopped = writer.stop().then(() => {
      order.push('stopped')
    })
    try {
      await Promise.resolve()
      expect(order).toEqual([])
    } finally {
      release()
    }
    await stopped
    expect(order).toEqual(['delivered', 'stopped'])
  })
})
