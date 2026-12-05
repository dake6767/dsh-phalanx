import { readFileSync } from 'node:fs'
/** Release-owned runtime identity, shared by source and installed layouts. */
export function declaredRuntimeRevision(): string {
  const value = JSON.parse(readFileSync(new URL('../../runtime-versions.json', import.meta.url), 'utf8')) as { dsh?: { revision?: string } }
  if (!value.dsh?.revision || !/^[a-f0-9]{40}$/u.test(value.dsh.revision)) throw new Error('Runtime revision is unavailable')
  return value.dsh.revision
}

/** Platform version declared by the release package, used for catalog `engines.platform` matching. */
export function declaredPlatformVersion(): string {
  const value = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }
  if (!value.version || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(value.version)) throw new Error('Platform version is unavailable')
  return value.version
}

export function pluginCompatibilityTarget(): string {
  const value = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }
  return `${value.version}/${declaredRuntimeRevision()}`
}

/** These releases share the same verified plugin preparation contract at this exact DSH revision. */
export function pluginCompatibilityPredecessors(target: string): readonly string[] {
  const revision = '9c2670d3bce5275e0d1610272958121af87787bb'
  const predecessors = ['0.1.39', '0.1.40', '0.1.41', '0.1.42', '0.1.43']
  const reviewedTargets = ['0.1.44', '0.1.45', '0.1.46', '0.1.47', '0.1.48']
  const index = reviewedTargets.findIndex(version => target === `${version}/${revision}`)
  if (index < 0) return []
  return [...predecessors, ...reviewedTargets.slice(0, index)].map(previous => `${previous}/${revision}`)
}
