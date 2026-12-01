import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Bind one packaged production dependency for both the service entry and the release inventory. */
export async function bindPackagedComposition(stage, compositionPackage) {
  const distribution = join(stage, 'dist/composition/community-distribution.js')
  if (compositionPackage !== undefined) {
    const manifest = JSON.parse(await readFile(join(stage, 'package.json'), 'utf8'))
    if (!/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/u.test(compositionPackage) || !Object.hasOwn(manifest.dependencies ?? {}, compositionPackage))
      throw Error('The composition package must be a declared production dependency')
    await writeFile(distribution, `export { communityOptions } from ${JSON.stringify(compositionPackage)}\n`)
  }
  const { communityOptions } = await import(pathToFileURL(distribution).href)
  if (!communityOptions || typeof communityOptions !== 'object' || Array.isArray(communityOptions)) throw Error('Invalid packaged community composition')
  return communityOptions
}
