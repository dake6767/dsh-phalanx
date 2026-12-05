export function installedUpgradeSteps(options: {
  signedCatalog: boolean
  credentialUpgrade: boolean
  bootstrapRequired: boolean
  databaseRollback: boolean
  executorJournalTransition: boolean
  realReply: boolean
  combination: boolean
}) {
  const { signedCatalog, credentialUpgrade, bootstrapRequired, databaseRollback, executorJournalTransition, realReply, combination } = options
  return [
    'release-source',
    'fixture',
    'baseline',
    'deployment-inputs',
    'configure',
    ...(signedCatalog ? ['legacy-mcp-import'] : []),
    'retained-catalog',
    'retained-plugin-library',
    ...(credentialUpgrade ? ['credential-seed'] : []),
    'retained-plugin-access',
    ...(credentialUpgrade ? ['credential-baseline'] : []),
    'retained-paused-data',
    'retained-state',
    'before',
    'original-download-sources',
    'previous-updater-check',
    ...(bootstrapRequired ? ['updater-bootstrap', 'updater-check'] : []),
    ...(databaseRollback ? ['observer-start', 'migration-recovery'] : []),
    ...(executorJournalTransition ? ['large-backup-inventory'] : []),
    ...(credentialUpgrade ? ['credential-rollback', 'credential-rollback-conversation'] : []),
    'capacity',
    'image-transition',
    'browser-session',
    'upgrade',
    'enter',
    ...(executorJournalTransition ? ['legacy-plugin-after'] : []),
    'after',
    ...(credentialUpgrade ? ['credential-after', 'credential-binding'] : []),
    ...(signedCatalog ? ['external-mcp-catalog'] : []),
    ...(realReply ? ['real-reply'] : []),
    ...(combination ? ['instance-combination'] : []),
    ...(databaseRollback ? ['observer-finish'] : []),
  ]
}
