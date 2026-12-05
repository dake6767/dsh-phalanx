import { executionCommandPath, executionProtectedOption, executionShortOption } from './execution-command-line.js'
import { BusinessRuleError } from './business-error.js'
import { invalidRequest, type SuiteCredentials, type SuiteCredentialUpdates } from './suite-catalog.js'
import type { CommunityExecutionInput, CommunityExecutionView } from './admin-contract.js'
import type { ExecutionConfiguration } from './platform-execution.js'

const invalid = () => new BusinessRuleError('invalid', 'Check the execution commands and variables.', 'execution-config-invalid')
const reserved = (name: string) =>
  /^(DSH_|LD_|DYLD_|NODE_|PYTHON)/iu.test(name) || /^(HOME|PATH|SHELL|TMPDIR|TMP|TEMP|BASH_ENV|ENV|IFS|CDPATH|GLOBIGNORE|SHELLOPTS|BASHOPTS)$/iu.test(name)
export function executionConfiguration(input: CommunityExecutionInput, previous?: ExecutionConfiguration): ExecutionConfiguration {
  if (
    !input ||
    typeof input !== 'object' ||
    typeof input.enabled !== 'boolean' ||
    !Array.isArray(input.commands) ||
    !Array.isArray(input.variables) ||
    (input.runtimeDependencies !== undefined &&
      (!Array.isArray(input.runtimeDependencies) ||
        input.runtimeDependencies.some(name => typeof name !== 'string' || !name) ||
        new Set(input.runtimeDependencies).size !== input.runtimeDependencies.length)) ||
    input.commands.length > 32 ||
    input.variables.length > 64 ||
    (input.enabled && !input.commands.length) ||
    input.prepare !== undefined
  )
    throw invalid()
  const commands = input.commands.map((row: CommunityExecutionInput['commands'][number]) => {
    if (
      !row ||
      !executionCommandPath(row.command) ||
      (row.source !== undefined && (!executionCommandPath(row.source) || !row.source.includes('/'))) ||
      (row.memberPath !== undefined && (!row.source || !executionCommandPath(row.memberPath) || !row.memberPath.includes('/'))) ||
      (row.blockedOptions !== undefined &&
        (!Array.isArray(row.blockedOptions) || row.blockedOptions.length > 100 || row.blockedOptions.some(value => !executionProtectedOption(value)))) ||
      (row.shortOptionsWithValue !== undefined &&
        (!Array.isArray(row.shortOptionsWithValue) ||
          row.shortOptionsWithValue.length > 100 ||
          row.shortOptionsWithValue.some(value => !executionShortOption(value)))) ||
      !Array.isArray(row.blocked) ||
      row.blocked.length > 100 ||
      row.blocked.some((value: unknown) => typeof value !== 'string' || value.length > 256 || value.includes('\0'))
    )
      throw invalid()
    return {
      command: row.command,
      ...(row.source ? { source: row.source } : {}),
      ...(row.memberPath ? { memberPath: row.memberPath } : {}),
      ...(row.blockedOptions?.length ? { blockedOptions: [...new Set(row.blockedOptions)] } : {}),
      ...(row.shortOptionsWithValue?.length ? { shortOptionsWithValue: [...new Set(row.shortOptionsWithValue)] } : {}),
      blocked: [...new Set(row.blocked)],
    }
  })
  const variables = input.variables.map((row: CommunityExecutionInput['variables'][number]) => {
    if (
      !row ||
      typeof row.name !== 'string' ||
      !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/u.test(row.name) ||
      reserved(row.name) ||
      typeof row.secret !== 'boolean' ||
      (row.value !== undefined && (typeof row.value !== 'string' || row.value.length > 65536 || row.value.includes('\0')))
    )
      throw invalid()
    const old = previous?.variables.find(value => value.name === row.name)
    if (row.credentialId !== undefined) {
      if (!row.secret || typeof row.credentialId !== 'string' || !row.credentialId.trim() || row.value) throw invalid()
      return { name: row.name, secret: true, value: '', credentialId: row.credentialId }
    }
    if (old?.credentialId && row.secret && !row.value) return { ...old }
    // A saved secret cannot be made readable simply by changing its classification.
    if (old?.secret && !row.secret && (row.value === undefined || row.value === '')) throw invalid()
    return { name: row.name, secret: row.secret, value: row.secret && old?.secret && !row.value ? old.value : (row.value ?? old?.value ?? '') }
  })
  const optionalVariables = input.optionalVariables ?? previous?.optionalVariables?.filter(name => variables.some(row => row.name === name))
  if (
    optionalVariables !== undefined &&
    (!Array.isArray(optionalVariables) ||
      optionalVariables.some(name => typeof name !== 'string' || !variables.some(row => row.name === name)) ||
      new Set(optionalVariables).size !== optionalVariables.length)
  )
    throw invalid()
  if (new Set(commands.map(row => row.command)).size !== commands.length || new Set(variables.map(row => row.name)).size !== variables.length) throw invalid()
  return {
    ...(previous?.rowRevision !== undefined ? { rowRevision: previous.rowRevision } : {}),
    ...(optionalVariables?.length ? { optionalVariables: [...optionalVariables] } : {}),
    ...(previous?.suiteOrigin ? { suiteOrigin: previous.suiteOrigin } : {}),
    ...(previous?.contributionReceipt ? { contributionReceipt: previous.contributionReceipt } : {}),
    ...(previous?.awaitingPreparation ? { awaitingPreparation: true } : {}),
    ...(previous?.approvedContribution ? { approvedContribution: previous.approvedContribution } : {}),
    enabled: input.enabled,
    commands,
    variables,
    ...(input.runtimeDependencies ? { runtimeDependencies: [...input.runtimeDependencies] } : {}),
  }
}

export const variableView = ({
  name,
  value,
  secret,
  credentialId,
}: ExecutionConfiguration['variables'][number]): CommunityExecutionView['variables'][number] => ({
  name,
  secret,
  configured: !!value,
  ...(credentialId ? { credentialId } : {}),
  ...(secret ? { last4: credentialId && Array.from(value).length <= 4 ? '' : Array.from(value).slice(-4).join('') } : { value }),
})

export function suiteVariable(name: string, choice: SuiteCredentials[string] | undefined, saved?: ExecutionConfiguration['variables'][number]) {
  if (typeof choice === 'string') return { name, secret: true, value: choice }
  const credentialId = choice?.credentialId ?? saved?.credentialId
  return credentialId ? { name, secret: true, credentialId, value: '' } : { name, secret: true, value: saved?.value ?? '' }
}

export function suiteCredentialVariables(current: ExecutionConfiguration, credentials: SuiteCredentialUpdates) {
  if (Object.keys(credentials).some(name => !current.variables.some(row => row.name === name))) throw invalidRequest()
  return current.variables.map(row => {
    const choice = credentials[row.name]
    if (choice === null) {
      if (!row.secret || !current.optionalVariables?.includes(row.name)) throw invalidRequest()
      return { name: row.name, secret: true, value: '' }
    }
    return row.secret ? suiteVariable(row.name, choice, row) : row
  })
}

export function snapshotVariable(row: ExecutionConfiguration['variables'][number]) {
  return { name: row.name, secret: row.secret, hadValue: row.value !== '', ...(row.credentialId ? { credentialId: row.credentialId } : {}) }
}
