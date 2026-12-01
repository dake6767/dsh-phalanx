import { mkdir, readFile, rm, writeFile, chmod, cp, access } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { bindPackagedComposition } from './composition.mjs'
import { sha256, assetNamesFor } from './integrity.mjs'
import { packageExecutor, executorSources } from '../install/executor-package.mjs'
import { run } from './process.mjs'

const { positionals, values } = parseArgs({ allowPositionals: true, options: { 'dev-arm64': { type: 'boolean' }, 'composition-package': { type: 'string' } } })
if (positionals.length !== 1) throw Error('Supply the package output directory')
const developmentArm64 = values['dev-arm64']
const architecture = developmentArm64 ? 'arm64' : 'amd64'
if (process.platform !== 'linux' || process.arch !== (developmentArm64 ? 'arm64' : 'x64'))
  throw new Error('Build on the native target Linux architecture; arm64 requires --dev-arm64')
const platform = `linux/${architecture}`
const assetNames = assetNamesFor(platform)
const output = resolve(positionals[0])
const stage = join(output, 'platform')
const versions = JSON.parse(await readFile('runtime-versions.json', 'utf8'))
const nodeArchiveInput = developmentArm64 ? versions.nodeLinuxArm64 : versions.nodeLinuxAmd64
const commit = run('git', ['rev-parse', 'HEAD'])
await mkdir(output, { recursive: true })
await rm(stage, { recursive: true, force: true })
run('corepack', ['pnpm', '--filter', 'dsh-phalanx', 'deploy', '--legacy', '--prod', stage], { stdio: 'inherit' })
// pnpm deploy excludes nested workspace packages, including the separately built UI.
await cp(resolve('admin-ui/dist'), join(stage, 'admin-ui/dist'), { recursive: true })
await Promise.all(
  ['dist/composition/cli.js', 'dist/maintenance.en.html', 'dist/maintenance.zh-CN.html', 'admin-ui/dist/community.html'].map(name => access(join(stage, name))),
)
const nodeArchive = join(output, 'node.tar.xz')
run('curl', [
  '--fail',
  '--location',
  '--retry',
  '3',
  '--output',
  nodeArchive,
  nodeArchiveInput.url.replace('https://nodejs.org/dist/', process.env.DSH_PHALANX_NODE_DOWNLOAD_PREFIX ?? 'https://nodejs.org/dist/'),
])
if (sha256(await readFile(nodeArchive)) !== nodeArchiveInput.sha256) throw new Error('Pinned Node archive checksum mismatch')
await mkdir(join(stage, 'node'))
run('tar', ['-xJf', nodeArchive, '--strip-components=1', '-C', join(stage, 'node')])
await rm(nodeArchive)
const composition = await bindPackagedComposition(stage, values['composition-package'])
const { communitySchemaInventory } = await import(pathToFileURL(join(stage, 'dist/adapters/community-schemas.js')).href)
const schemas = communitySchemaInventory(composition.schemas)
await writeFile(join(stage, 'build-info.json'), JSON.stringify({ commit, platform, versions, schemas }, null, 2) + '\n')
await writeFile(
  join(stage, 'start'),
  '#!/bin/sh\nset -eu\ncd "$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"\nexec ./node/bin/node dist/composition/cli.js "$@"\n',
)
await chmod(join(stage, 'start'), 0o755)
await packageExecutor(join(stage, 'updater'), commit)
await writeFile(join(output, 'updater.json'), JSON.stringify(await executorSources()) + '\n')
const epoch = run('git', ['show', '-s', '--format=%ct', 'HEAD'])
run('tar', ['--sort=name', `--mtime=@${epoch}`, '--owner=0', '--group=0', '--numeric-owner', '-czf', join(output, assetNames[0]), '-C', stage, '.'])
await rm(stage, { recursive: true })
