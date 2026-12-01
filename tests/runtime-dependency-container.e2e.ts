// Validation: T2; real credentials: none; actual Linux rootless DSH. Missing inputs must fail the T2 report gate.
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { containerClientEnvironment, execFileText } from '../src/adapters/runtime-command.js'
import { ContainerExecutionProcess } from '../src/adapters/execution-container-process.js'
import { FileExecutionArtifacts } from '../src/adapters/execution-artifacts.js'
import { createRuntimeStorage } from '../src/composition/runtime-storage.js'
import { openTestDatabase } from './support/community-application.js'
import { validationRuntimePreparer } from './support/validation-downloads.js'
import { RuntimeDependencyPreparationFailure } from '../src/domain/runtime-dependency.js'
import { runtimeSettings } from './support/real-dsh-kit.js'
import { assertPinnedDshRevision, runtimeSection } from './support/real-dsh-runtime.js'
import { removeCommunityFixture } from './fixtures/owned-cleanup.js'

it.skipIf(!runtimeSettings.containerImage)(
  'prepares npm and downloaded CLI dependencies and validates their immutable fixed paths in fresh containers',
  async () => {
    assertPinnedDshRevision(runtimeSettings)
    const root = await mkdtemp(join(tmpdir(), 'runtime-dependency-container-'))
    const process = new ContainerExecutionProcess(runtimeSection(root, 'https://example.test', runtimeSettings)),
      artifacts = new FileExecutionArtifacts(join(root, '.trees'))
    const preparer = validationRuntimePreparer(process, artifacts)
    try {
      await preparer.recover()
      expect(preparer.isolated).toBe(true)
      for (const definition of [
        {
          name: 'mmx',
          prepareCommand: 'npm install --prefix "$RD_OUT" --ignore-scripts --no-audit --no-fund mmx-cli@1.0.28',
          pathDirectories: ['node_modules/.bin'],
          checkCommand: 'mmx --version',
        },
        {
          name: 'news',
          prepareCommand:
            'mkdir bin; curl -fL --connect-timeout 15 --max-time 180 https://mat1.gtimg.com/qqcdn/qqnews/cli/hub/tencent-news/setup.sh -o /tmp/news-setup.sh && TENCENT_NEWS_INSTALL="$RD_OUT/.news" sh /tmp/news-setup.sh && cp .news/bin/tencent-news-cli bin/tencent-news-cli',
          pathDirectories: ['bin'],
          checkCommand: 'tencent-news-cli help',
        },
      ]) {
        let preparationOutput = ''
        const prepared = await preparer
          .prepare(
            {
              ...definition,
              prepareCommand: definition.prepareCommand + ' && test "$PWD" = "$RD_OUT" && touch "$HOME/preparation-only"',
              checkCommand: 'test ! -e "$HOME/preparation-only" && ' + definition.checkCommand,
            },
            async output => {
              preparationOutput = output
            },
            new AbortController().signal,
          )
          .catch(error => {
            if (!(error instanceof RuntimeDependencyPreparationFailure)) throw error
            // The preparer already redacts deployer proxy credentials from progress.
            throw new Error(`Runtime dependency ${definition.name}: ${error.code}; ${error.log}\n${preparationOutput.slice(-4000)}`, { cause: error })
          })
        expect(prepared.checks.every(check => check.passed)).toBe(true)
        expect(prepared.commands).toContain(definition.name === 'mmx' ? 'mmx' : 'tencent-news-cli')
        const output: string[] = []
        const exit = await process.run(
          {
            mounts: [{ host: prepared.directory, mounted: prepared.mountedPath, readOnly: true }],
            cwd: prepared.mountedPath,
            command: '/bin/sh',
            argv: ['-c', 'if touch "$RD_OUT/write-test" 2>/dev/null; then exit 9; fi; ' + definition.checkCommand],
            stdin: new Uint8Array(),
            environment: {
              HOME: '/tmp/phalanx-home',
              TMPDIR: '/tmp',
              RD_OUT: prepared.mountedPath,
              PATH: [...prepared.pathDirectories.map(path => `${prepared.mountedPath}/${path}`), '/usr/local/bin', '/usr/bin', '/bin'].join(':'),
            },
          },
          async event => {
            output.push(Buffer.from(event.data).toString())
          },
          new AbortController().signal,
        )
        expect(exit).toBe(0)
        expect(output.join('').length).toBeGreaterThan(0)
      }
    } finally {
      await process.stop()
      await artifacts.collect([])
      await removeCommunityFixture(root)
    }
  },
  600000,
)

it.skipIf(!runtimeSettings.containerImage)(
  'keeps the current command callable during preparation and protects an active old version across two successful switches',
  async () => {
    const { RuntimeDependencies } = await import('../src/use-cases/runtime-dependencies.js')
    const { mkdir, readdir, writeFile } = await import('node:fs/promises')
    assertPinnedDshRevision(runtimeSettings)
    const root = await mkdtemp(join(tmpdir(), 'dependency-switch-')),
      process = new ContainerExecutionProcess(runtimeSection(root, 'https://example.test', runtimeSettings))
    const tree = join(root, '.trees'),
      artifacts = new FileExecutionArtifacts(tree),
      database = await openTestDatabase(root),
      runtimeStorage = createRuntimeStorage(database)
    const actor = { username: 'admin', spaceId: 'admin-space', sessionEpoch: 0 }
    const dependencies = new RuntimeDependencies(
      { get: async () => ({ ...actor, admin: true, disabled: false, groupId: 'admin', hasLocalPassword: true, email: '', createdAt: 0, updatedAt: 0 }) },
      runtimeStorage.store,
      validationRuntimePreparer(process, artifacts),
      { now: () => Date.now() },
    )
    const definition = (version: string, gate = false) => ({
      name: 'example',
      pathDirectories: ['bin'],
      checkCommand: 'example',
      prepareCommand: `set -eu; mkdir bin; printf '%s\n' '${version}' > version; printf '%s\n' '#!/bin/sh' 'if [ "\${1:-}" = hold ]; then echo held; while [ ! -e /call-gate/release ]; do sleep 0.02; done; fi' 'cat "$RD_OUT/version"' > bin/example; chmod +x bin/example; ${gate ? 'echo candidate-waiting; while [ ! -e release ]; do sleep 0.02; done' : ':'}`,
    })
    const callGate = join(root, 'call-gate')
    await mkdir(callGate)
    const invoke = (hold = false, started = () => {}) =>
      dependencies.withPrepared(['example'], async versions => {
        const version = versions[0]!,
          output: string[] = []
        const exit = await process.run(
          {
            mounts: [
              { host: version.directory, mounted: version.mountedPath, readOnly: true },
              { host: callGate, mounted: '/call-gate' },
            ],
            cwd: version.mountedPath,
            command: version.mountedPath + '/bin/example',
            argv: hold ? ['hold'] : [],
            stdin: new Uint8Array(),
            environment: { HOME: '/tmp/phalanx-home', RD_OUT: version.mountedPath, PATH: '/usr/local/bin:/usr/bin:/bin' },
          },
          async event => {
            const chunk = Buffer.from(event.data).toString()
            output.push(chunk)
            if (chunk.includes('held')) started()
          },
          new AbortController().signal,
        )
        expect(exit).toBe(0)
        return output.join('')
      })
    try {
      await runtimeStorage.initialize()
      await dependencies.recover()
      await dependencies.create(actor, definition('v1'))
      await dependencies.prepare(actor, 'example')
      const first = dependencies.ready(['example'])[0]!.id
      let started!: () => void
      const held = new Promise<void>(resolve => {
          started = resolve
        }),
        oldCall = invoke(true, started)
      await held
      const owned = async (): Promise<{ Id: string; Labels: Record<string, string> }[]> =>
        JSON.parse(
          await execFileText(
            runtimeSettings.containerRuntimeCli,
            ['ps', '--all', '--filter', 'label=dsh-phalanx.execution=' + process.ownership, '--format', 'json'],
            { env: containerClientEnvironment() },
          ),
        )
      const ordinary = await owned()
      expect(ordinary).toHaveLength(1)
      expect(ordinary[0]!.Labels['dsh-phalanx.preparation']).toBeUndefined()
      await dependencies.update(actor, 'example', definition('v2', true))
      await expect.poll(async () => (await dependencies.view(actor, 'example')).log.includes('candidate-waiting')).toBe(true)
      const preparing = await owned()
      expect(preparing.find(row => row.Id === ordinary[0]!.Id)!.Labels['dsh-phalanx.preparation']).toBeUndefined()
      const preparations = preparing.filter(row => row.Labels['dsh-phalanx.preparation'] === 'runtime-dependency')
      expect(preparations).toHaveLength(1)
      expect(preparations[0]!.Labels['dsh-phalanx.user']).toBeUndefined()
      expect(preparations[0]!.Labels['dsh-phalanx.space']).toBeUndefined()
      expect(await invoke()).toBe('v1\n')
      const candidate = (await readdir(tree)).find(id => id !== first)!
      await writeFile(join(tree, candidate, 'release'), '')
      await dependencies.prepare(actor, 'example')
      expect(await invoke()).toBe('v2\n')
      await dependencies.update(actor, 'example', definition('v3'))
      await dependencies.prepare(actor, 'example')
      expect(await invoke()).toBe('v3\n')
      expect(await readdir(tree)).toContain(first)
      await writeFile(join(callGate, 'release'), '')
      expect(await oldCall).toBe('held\nv1\n')
      expect(await readdir(tree)).not.toContain(first)
      const current = dependencies.ready(['example'])[0]!.id
      await dependencies.update(actor, 'example', { ...definition('broken'), checkCommand: 'exit 7' })
      await dependencies.prepare(actor, 'example')
      expect(await dependencies.view(actor, 'example')).toMatchObject({ stage: 'failed', failureCode: 'check-failed' })
      expect(dependencies.ready(['example'])[0]!.id).toBe(current)
      expect(await invoke()).toBe('v3\n')
    } finally {
      await writeFile(join(callGate, 'release'), '')
      try {
        await process.stop()
        await dependencies.stop()
        await artifacts.collect([])
      } finally {
        try {
          await runtimeStorage.close()
        } finally {
          try {
            await database.close()
          } finally {
            await removeCommunityFixture(root)
          }
        }
      }
    }
  },
  180000,
)
