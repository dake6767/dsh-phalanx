import { createCommunitySessionIssuer } from '../inbound/community-session-issuer.js'
import { createNativePluginServiceGateway, NATIVE_SERVICE_BODY_LIMIT, NATIVE_SERVICE_TIMEOUT_MS } from '../inbound/native-plugin-service-gateway.js'
import { CommunityMemberInstances } from '../use-cases/community-member-instances.js'
import { FileInitialModelDefaults } from '../adapters/initial-model-defaults.js'
import { InitialModelSetup } from '../use-cases/initial-model-setup.js'
import type { PluginIntake } from '../use-cases/plugin-intake.js'
import { createNativePluginHistoryGateway } from '../inbound/native-plugin-history-gateway.js'
import type { NativeFeatures } from '../use-cases/native-features.js'
import type { Agent, IncomingMessage } from 'node:http'
import { BootstrapDatabase } from '../adapters/bootstrap-database.js'
import { CommunityBootstrapCredential } from '../adapters/community-bootstrap.js'
import { FileCommunityMaintenance } from '../adapters/community-maintenance.js'
import { SharedCommunityModelUpstream } from '../adapters/community-model-upstream.js'
import { UnixCommunitySystemUpdate } from '../adapters/community-system-update.js'
import { FileCommunityUserSpaces } from '../adapters/community-user-spaces.js'
import { communityWebToolsUpstream } from '../adapters/community-web-tools-upstream.js'
import { MemberMcpProbe } from '../adapters/mcp-member-probe.js'
import { GatewayMcpProbe } from '../adapters/mcp-probe.js'
import { McpHttpWire } from '../adapters/mcp-wire.js'
import { MemorySessionRegistry } from '../adapters/memory-session-registry.js'
import { PlatformDatabase } from '../adapters/platform-database.js'
import { FilePluginArchiveSource } from '../adapters/plugin-archive-source.js'
import { NodePluginUpstreamTransport } from '../adapters/plugin-upstream-transport.js'
import { PostgresCommunityAccountStore } from '../adapters/postgres-community-accounts.js'
import { PostgresCommunityModelAccess } from '../adapters/postgres-community-model-access.js'
import { PostgresPluginGrants } from '../adapters/postgres-plugin-grants.js'
import { PostgresPluginLibraryStore } from '../adapters/postgres-plugin-library.js'
import type { PluginUpstreamsPort } from '../ports/plugin-upstreams.js'
import { PostgresSharedModelStore } from '../adapters/postgres-shared-model-store.js'
import { PostgresSystemStatus } from '../adapters/postgres-system-status.js'
import { NodeNetworkResolver, NodeNetworkTransport } from '../adapters/public-network.js'
import { declaredRuntimeRevision } from '../adapters/runtime-revision.js'
import { ContainerServicePreviewTransport, RandomPreviewCapabilities } from '../adapters/service-preview-transport.js'
import { type CommunityConfig } from '../domain/community-config.js'
import { SHARED_MCP_REQUEST_CEILING_MS } from '../domain/mcp-service.js'
import { createCommunityInterface } from './community-interface.js'
import { communityAccountRoutes } from '../inbound/community-account-routes.js'
import type { PlatformVoice } from '../use-cases/platform-voice.js'
import { createCommunityAdminRoute } from '../inbound/community-admin-route.js'
import { protectCommunityEntry } from '../inbound/community-http-entry.js'
import { createCommunityMemberRoute } from '../inbound/community-member-route.js'
import { createCommunityModelGateway } from '../inbound/community-model-gateway.js'
import { createCommunityNetworkProxy } from '../inbound/community-network-proxy.js'
import { secureCommunityProxyCookies } from '../inbound/community-proxy-cookies.js'
import { createCommunityWebToolsGateway } from '../inbound/community-web-tools-gateway.js'
import { createContributionGateway } from '../inbound/contribution-route.js'
import { createExecutionGateway } from '../inbound/execution-gateway.js'
import { createHttpEntry } from '../inbound/http-entry.js'
import { createMcpGateway } from '../inbound/mcp-gateway.js'
import { PlatformSessionCodec, authenticatedAccount, createEntrySessionGate, previewIdentity, rememberRuntimeCookie } from '../inbound/platform-session.js'
import { CommunityExtensionRoutes } from '../inbound/community-extension-routes.js'
import { CommunityExtensions } from './community-extensions.js'
import { WEB_TOOLS_GATEWAY_PATHS } from '../dsh/web-tools.js'
import { createPluginDownload } from '../inbound/plugin-download.js'
import { createPluginMarketRoute } from '../inbound/plugin-market-route.js'
import { createPluginUpstreamGateway } from '../inbound/plugin-upstream-gateway.js'
import { createRuntimeProxy } from '../inbound/runtime-proxy.js'
import { createGatewayOnlyServer, createPublicServer } from '../inbound/public-server.js'
import { servicePreviewEntry } from '../inbound/service-preview-entry.js'
import { createServicePreviewGateway } from '../inbound/service-preview-gateway.js'
import { createSignedInAccountRoutes } from '../inbound/signed-in-account-routes.js'
import { createUsageReportGateway } from '../inbound/usage-report-gateway.js'
import type { Clock } from '../ports/clock.js'
import type { CommunityRuntimePort } from '../ports/community-runtime.js'
import { CommunityAccountAdministration } from '../use-cases/community-account-administration.js'
import { CommunityDatabaseOnboarding } from '../use-cases/community-database-onboarding.js'
import { CommunityEntry } from '../use-cases/community-entry.js'
import { CommunityModelAuthorization } from '../use-cases/community-model-authorization.js'
import { CommunityNetworkAccess } from '../use-cases/community-network-access.js'
import { CommunityOnboarding } from '../use-cases/community-onboarding.js'
import { CommunitySystemStatus } from '../use-cases/community-system-status.js'
import { CommunitySystemUpdate } from '../use-cases/community-system-update.js'
import { DownloadSources } from '../use-cases/download-sources.js'
import { PlatformSearchSettings } from '../use-cases/platform-search-settings.js'
import type { PlatformSearchSettingsStore } from '../ports/platform-search-settings.js'
import { ExecutionAdministration } from '../use-cases/execution-administration.js'
import { ExecutionOperations } from '../use-cases/execution-operations.js'
import { InstanceResources } from '../use-cases/instance-resources.js'
import { ManagedPluginAdministration } from '../use-cases/managed-plugin-administration.js'
import { McpCatalogImports } from '../use-cases/mcp-catalog-imports.js'
import { McpConnectionTest } from '../use-cases/mcp-connection-test.js'
import { McpServices } from '../use-cases/mcp-services.js'
import { McpSharedRuntime } from '../use-cases/mcp-shared-runtime.js'
import { MemberContributions } from '../use-cases/member-contributions.js'
import { NativePluginDownloads } from '../use-cases/native-plugin-downloads.js'
import { PlatformExecution } from '../use-cases/platform-execution.js'
import { PluginAccessAdministration } from '../use-cases/plugin-access-administration.js'
import { PluginLibrary } from '../use-cases/plugin-library.js'
import type { PluginUpdates } from '../use-cases/plugin-updates.js'
import { PluginLocalCopies } from '../use-cases/plugin-local-copies.js'
import { PluginMarket } from '../use-cases/plugin-market.js'
import { PluginUpstreamAccess } from '../use-cases/plugin-upstream-access.js'
import { PluginUpstreamAdministration } from '../use-cases/plugin-upstream-administration.js'
import { PluginUpstreamTest } from '../use-cases/plugin-upstream-test.js'
import { RuntimeDependencies } from '../use-cases/runtime-dependencies.js'
import { ServicePreview } from '../use-cases/service-preview.js'
import { SharedModelAdministration } from '../use-cases/shared-model-administration.js'
import { SkillLibrary } from '../use-cases/skill-library.js'
import { SkillPacks } from '../use-cases/skill-packs.js'
import { UsagePolicy } from '../use-cases/usage-policy.js'
import { CommunityLifecycle } from './community-lifecycle.js'
import { createExpertLibrary } from './expert-library.js'
import { createSuiteApplication } from './suite-application.js'

import { CommunityEnvironmentRecovery } from '../use-cases/community-environment-recovery.js'

import type { CommunityApplicationOptions } from './community-application-options.js'
/** Wires HTTP gateways and entry handlers around the application's single lifecycle owner. */
export function createCommunityEntryHandlers(input: {
  accounts: PostgresCommunityAccountStore
  modelAccess: PostgresCommunityModelAccess
  pluginStore: PostgresPluginLibraryStore
  pluginGrants: PostgresPluginGrants
  upstreamStore: Pick<PluginUpstreamsPort, 'list' | 'authorizationRevision'>
  localCopies: PluginLocalCopies
  runtime: CommunityRuntimePort
  nativePluginHistory: import('../ports/native-plugin-history.js').MemberNativePluginHistory
  nativeFeatures: NativeFeatures
  experts: ReturnType<typeof createExpertLibrary>['experts']
  upstreamTransport: NodePluginUpstreamTransport
  nativeDownloads: NativePluginDownloads
  nativeServices: import('../use-cases/native-plugin-service-access.js').NativePluginServiceAccess
  dataRoot: string
  usage: UsagePolicy
  config: CommunityConfig
  mcp: McpServices
  entry: CommunityEntry
  userSpaces: FileCommunityUserSpaces
  memberGatewayAccess: ConstructorParameters<typeof MemberMcpProbe>[4]
  sharedMcp: McpSharedRuntime
  options: CommunityApplicationOptions
  contributions: MemberContributions
  execution: PlatformExecution
  connections: MemorySessionRegistry
  modelStore: PostgresSharedModelStore
  platformSearch: PlatformSearchSettingsStore
  platformVoice: PlatformVoice
  testOnlyWebToolsBaseUrl: string | undefined
  sessions: PlatformSessionCodec
  clock: Clock
  credential: CommunityBootstrapCredential
  databaseBootstrap: BootstrapDatabase
  database: PlatformDatabase
  executionAdministration: ExecutionAdministration
  accessAdministration: PluginAccessAdministration
  modelAdministration: SharedModelAdministration
  managedAdministration: ManagedPluginAdministration
  onboarding: CommunityOnboarding
  environment: CommunityEnvironmentRecovery
  administration: CommunityAccountAdministration
  instanceResources: InstanceResources
  market: PluginMarket
  runtimeDependencies: RuntimeDependencies
  suites: ReturnType<typeof createSuiteApplication>['suites']
  downloads: DownloadSources
  executionOperations: ExecutionOperations
  upstreams: PluginUpstreamAdministration
  upstreamTest: PluginUpstreamTest
  pluginIntake: PluginIntake
  pluginUpdates: PluginUpdates
  plugins: PluginLibrary
  skills: SkillLibrary
  skillPacks: SkillPacks
  maintenance: FileCommunityMaintenance
  lifecycle: () => CommunityLifecycle
  ownAgent: (agent: Agent) => void
  ownProxy: (proxy: { close(): void }) => void
}) {
  const {
    accounts,
    modelAccess,
    pluginStore,
    pluginGrants,
    upstreamStore,
    localCopies,
    runtime,
    nativeFeatures,
    nativePluginHistory,
    experts,
    upstreamTransport,
    nativeDownloads,
    dataRoot,
    usage,
    config,
    mcp,
    entry,
    userSpaces,
    memberGatewayAccess,
    sharedMcp,
    options,
    contributions,
    execution,
    connections,
    modelStore,
    platformSearch,
    platformVoice,
    testOnlyWebToolsBaseUrl,
    sessions,
    clock,
    credential,
    databaseBootstrap,
    database,
    executionAdministration,
    accessAdministration,
    modelAdministration,
    managedAdministration,
    onboarding,
    environment,
    administration,
    instanceResources,
    market,
    runtimeDependencies,
    suites,
    downloads,
    executionOperations,
    upstreams,
    upstreamTest,
    plugins,
    pluginIntake,
    pluginUpdates,
    skills,
    skillPacks,
    maintenance,
    lifecycle,
    ownAgent,
    ownProxy,
  } = input
  const pluginUpstreams = createPluginUpstreamGateway({
    usage,
    access: new PluginUpstreamAccess(accounts, modelAccess, pluginStore, pluginGrants, upstreamStore, declaredRuntimeRevision(), localCopies, runtime, experts),
    transport: upstreamTransport,
    connections,
  })
  const modelAuthorization = new CommunityModelAuthorization(accounts, modelAccess)
  const pluginDownloads = createPluginDownload({
    connections,
    authorization: modelAuthorization,
    downloads: nativeDownloads,
    archives: new FilePluginArchiveSource(dataRoot),
  })
  const nativeHistoryGateway = createNativePluginHistoryGateway(modelAuthorization, nativePluginHistory)
  const usageReports = createUsageReportGateway(modelAuthorization, usage)
  const mcpProbe = new GatewayMcpProbe(() => lifecycle().gatewayOrigin(), modelAccess, new McpHttpWire())
  const memberMcpProbe = new MemberMcpProbe(
    config.runtime,
    mcp.diagnostic.bind(mcp),
    username => entry.ensure(username, lifecycle().origin()),
    userSpaces,
    memberGatewayAccess,
  )
  const mcpTest = new McpConnectionTest(mcp, mcpProbe, memberMcpProbe)
  const mcpImports = new McpCatalogImports(mcp, mcpTest, mcpProbe)
  const mcpGateway = createMcpGateway({
    authorization: modelAuthorization,
    services: mcp,
    shared: sharedMcp,
    wire: new McpHttpWire(),
    transport: options.mcpTransport ?? new NodePluginUpstreamTransport('idle'),
    sharedTransport: options.mcpTransport ?? new NodePluginUpstreamTransport('idle', SHARED_MCP_REQUEST_CEILING_MS),
    usage,
    connections,
  })
  const contributionGateway = createContributionGateway(contributions, modelAuthorization, entry.account.bind(entry))
  const executionGateway = createExecutionGateway(execution, modelAuthorization, connections)
  const model = createCommunityModelGateway({ authorization: modelAuthorization, connections, usage, upstream: new SharedCommunityModelUpstream(modelStore) })
  const webTools = createCommunityWebToolsGateway({
    authorization: modelAuthorization,
    connections,
    usage,
    upstream: communityWebToolsUpstream(platformSearch, testOnlyWebToolsBaseUrl),
  })
  const networkAccess = new CommunityNetworkAccess(modelAuthorization, new NodeNetworkResolver(config.listen.publicOrigin, config.network?.hostPublicAddresses))
  const network = createCommunityNetworkProxy({ access: networkAccess, transport: new NodeNetworkTransport(), connections })
  const { agent: proxyAgent, proxy } = createRuntimeProxy()
  ownAgent(proxyAgent)
  ownProxy(proxy)
  const session = createEntrySessionGate(sessions, accounts)
  const authenticate = session.authenticate
  const preview = new ServicePreview(
    accounts,
    runtime,
    clock,
    [config.listen.port, config.runtime.container?.internalPort ?? 4180, config.runtime.container?.gatewayPort ?? 3081, config.preview?.port ?? 0],
    new RandomPreviewCapabilities(),
  )
  const previewSession = async (request: IncomingMessage) => ((await authenticate(request)) ? previewIdentity(request, sessions) : undefined)
  const rememberCookie = (username: string, header: string | undefined) => rememberRuntimeCookie(connections, username, header)
  const { interfaceSlots, assets, loginPage, extensionDatabase } = createCommunityInterface(database, config.adminUiRoot)
  const origin = () => lifecycle().origin()
  proxy.on('proxyRes', secureCommunityProxyCookies(origin))
  const databaseOnboarding = new CommunityDatabaseOnboarding(
    credential,
    databaseBootstrap,
    () => lifecycle().activateRecords(),
    () => lifecycle().fail(),
  )
  const signedInAccounts = createSignedInAccountRoutes({ sessions, accounts, entry, origin })
  const signedIn = createCommunitySessionIssuer({ sessions, signedInAccounts, loginPage })
  const extensionRoutes = new CommunityExtensionRoutes(request => authenticatedAccount(request, sessions, accounts.get.bind(accounts)))
  const extensions = new CommunityExtensions(
    options.compose,
    () => ({
      database: extensionDatabase,
      secrets: database.cipher(),
      origin: origin().origin,
      getAccount: accounts.get.bind(accounts),
      manageAccount: administration.execute.bind(administration),
      listGroups: accounts.listGroups.bind(accounts),
      catalog: {
        models: modelAdministration.list.bind(modelAdministration),
        plugins: plugins.list.bind(plugins),
        upstreams: input.upstreams.list.bind(input.upstreams),
        mcp: mcp.list.bind(mcp),
        skills: skills.list.bind(skills),
        execution: executionAdministration.view.bind(executionAdministration),
        webTools: Object.keys(WEB_TOOLS_GATEWAY_PATHS),
      },
      provisionMember: input => accounts.create(input),
      onAccountCreated: listener => accounts.onCreated(listener),
      issueSession: async (request, response, verified) =>
        signedIn(request, response, origin(), await entry.verifiedSignIn(verified), [], 'remembered-accounts'),
    }),
    extensionRoutes.register.bind(extensionRoutes),
    interfaceSlots.register.bind(interfaceSlots),
  )
  const routes = communityAccountRoutes({
    loginPage,
    signedIn,
    onboarding,
    databaseOnboarding,
    entry,
    sessions,
    origin,
    signedInAccounts,
    recordsReady: () => lifecycle().recordsReady(),
  })
  const recovery = createCommunityMemberRoute({
    menu: (account, locale, deferred) => interfaceSlots.identityMenu(account, locale, extensions.signal, deferred),
    entry,
    environment,
    features: nativeFeatures,
    accountChoices: signedInAccounts.loginChoices,
  })
  const admin = createCommunityAdminRoute({
    navigation: () => interfaceSlots.adminPages(),
    memberInstances: new CommunityMemberInstances(accounts, runtime, connections),
    authenticate,
    onboarding,
    administration,
    runtime,
    assets,
    origin,
    instanceResources,
    systemStatus: new CommunitySystemStatus(accounts, new PostgresSystemStatus(database, () => databaseBootstrap.selection())),
    usage,
    nativeFeatures,
    experts,
    contributions,
    market,
    runtimeDependencies,
    suites,
    downloads,
    platformSearch: new PlatformSearchSettings(accounts, platformSearch),
    platformVoice,
    mcp,
    mcpTest,
    mcpImports,
    execution: executionAdministration,
    executionOperations,
    access: accessAdministration,
    upstreams,
    upstreamTest,
    models: modelAdministration,
    initialModel: new InitialModelSetup(modelAdministration, new FileInitialModelDefaults(config.initialModelDefaultsFile), modelStore),
    plugins,
    pluginIntake,
    pluginUpdates,
    skills,
    skillPacks,
    managed: managedAdministration,
    environment,
    updates: new CommunitySystemUpdate(accounts, options.systemUpdate ?? new UnixCommunitySystemUpdate()),
  })
  const runtimeMount = entry.spacePath.bind(entry)
  const runtimeStatus = entry.status.bind(entry)
  const currentRuntime = entry.currentInstance.bind(entry)
  const dispatch = createHttpEntry({
    extensions: extensionRoutes,
    onLogout: request => {
      const identity = previewIdentity(request, sessions)
      if (identity) preview.revoke(identity)
    },
    maintenance,
    origin,
    recordsReady: () => lifecycle().recordsReady(),
    connections,
    nativePluginHistory: nativeHistoryGateway,
    usageReports,
    contributions: contributionGateway,
    model,
    webTools,
    mcp: mcpGateway,
    execution: executionGateway,
    pluginUpstreams,
    processGateways: config.runtime.container === undefined,
    bootstrap: routes.bootstrap,
    admin,
    enter: routes.enter,
    market: createPluginMarketRoute({ experts, contributions, mcp, market, skills, skillPacks, entry }),
    loginForm: routes.loginForm,
    login: routes.login,
    signedInAccounts,
    recovery,
    session,
    runtimeMount,
    ...(runtime.check ? { checkRuntime: runtime.check.bind(runtime) } : {}),
    runtimeStatus,
    currentRuntime,
    startRuntime: entry.start.bind(entry),
    navigateRuntime: entry.navigate.bind(entry),
    rememberRuntimeCookie: rememberCookie,
    proxy,
  })

  const listeners = {
    startExtensions: extensions.start.bind(extensions),
    stopExtensions: async () => {
      try {
        await extensions.stop(extensionRoutes)
      } finally {
        await interfaceSlots.drain()
        await accounts.stop()
      }
    },
    sweepPreview: preview.sweep.bind(preview),
    ...(config.preview
      ? {
          createPreviewListener: createServicePreviewGateway({
            access: preview,
            transport: new ContainerServicePreviewTransport(config.runtime.container!.runtime),
            identity: previewSession,
            platformOrigin: origin,
            previewOrigin: () => new URL(config.preview!.publicOrigin),
            available: () => lifecycle().recordsReady() && !maintenance.closed(),
            connections,
          }),
        }
      : {}),
    createGatewayListener: () =>
      createGatewayOnlyServer({
        nativePluginHistory: nativeHistoryGateway,
        usageReports,
        contributions: contributionGateway,
        maintenance,
        connections,
        model,
        webTools,
        network,
        pluginDownloads,
        pluginUpstreams,
        nativeServices: createNativePluginServiceGateway({
          access: input.nativeServices,
          transport: new NodePluginUpstreamTransport('bounded', NATIVE_SERVICE_TIMEOUT_MS, NATIVE_SERVICE_BODY_LIMIT),
          connections,
          usage,
        }),
        mcp: mcpGateway,
        execution: executionGateway,
      }),
    createListener: () =>
      createPublicServer({
        connections,
        handle: protectCommunityEntry(
          servicePreviewEntry({
            connections,
            dispatch,
            access: preview,
            identity: previewSession,
            origin,
            previewOrigin: config.preview ? new URL(config.preview.publicOrigin).origin : undefined,
            available: () => lifecycle().recordsReady() && !maintenance.closed(),
          }),
          origin,
          extensionRoutes,
          loginPage,
        ),
        upgrade: {
          maintenance,
          origin,
          recordsReady: lifecycle().recordsReady.bind(lifecycle()),
          session,
          runtimeMount,
          ...(runtime.check ? { checkRuntime: runtime.check.bind(runtime) } : {}),
          runtimeStatus,
          currentRuntime,
          rememberCookie,
          connections,
          proxy,
        },
      }),
  }
  return { mcpImports, memberMcpProbe, mcpProbe, proxyAgent, proxy, preview, origin, databaseOnboarding, listeners }
}
