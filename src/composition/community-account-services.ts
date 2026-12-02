import type { PostgresCommunityAccountStore } from '../adapters/postgres-community-accounts.js'
import type { CommunityAccountAdministration } from '../use-cases/community-account-administration.js'
import type { CommunityCompositionContext } from './community-application-options.js'

type AccountServices = Pick<
  CommunityCompositionContext,
  'getAccount' | 'manageAccount' | 'listGroups' | 'provisionMember' | 'verifyMemberPassword' | 'resetMemberPassword' | 'onAccountCreated'
>

export function bindCommunityAccounts(accounts: PostgresCommunityAccountStore, administration: CommunityAccountAdministration): AccountServices {
  return {
    getAccount: accounts.get.bind(accounts),
    manageAccount: administration.execute.bind(administration),
    listGroups: accounts.listGroups.bind(accounts),
    provisionMember: accounts.create.bind(accounts),
    verifyMemberPassword: accounts.authenticate.bind(accounts),
    resetMemberPassword: administration.resetMemberPassword.bind(administration),
    onAccountCreated: listener => accounts.onCreated(listener),
  }
}
