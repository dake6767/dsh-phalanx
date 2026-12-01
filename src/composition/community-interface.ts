import { AsyncLocalStorage } from 'node:async_hooks'
import type { PlatformDatabase } from '../adapters/platform-database.js'
import type { CommunityCompositionContext } from './community-application-options.js'
import { fileURLToPath } from 'node:url'
import { FileAdminAssetSource } from '../adapters/file-admin-assets.js'
import { AdminAssetServer } from '../inbound/admin-assets.js'
import { createLoginPage } from '../inbound/community-account-pages.js'
import { CommunityInterfaceSlots } from '../inbound/community-interface-slots.js'

/** The login renderer, page allowlist and session descriptions share one graph's registrations. */
export function createCommunityInterface(database: PlatformDatabase, uiRoot = fileURLToPath(new URL('../../admin-ui/dist', import.meta.url))) {
  const menuSignal = new AsyncLocalStorage<AbortSignal>()
  const interfaceSlots = new CommunityInterfaceSlots((signal, read) => menuSignal.run(signal, read))
  const extensionDatabase: CommunityCompositionContext['database'] = {
    query: (statement, values) => database.query(statement, values, menuSignal.getStore()),
    transaction: (operation, committed) => database.transaction(operation, committed, menuSignal.getStore()),
  }
  const assets = new AdminAssetServer(new FileAdminAssetSource(uiRoot, 'community.html'), path => interfaceSlots.adminPage(path))
  return { interfaceSlots, assets, extensionDatabase, loginPage: createLoginPage(() => interfaceSlots.loginEntries()) }
}
