import type { SuiteCredentials, SuiteCredentialValue } from '../../src/domain/suite-catalog'
/** Blank fields mean "skip" in the wizard and "keep the saved value" in the details. */
export function filledCredentials(values: SuiteCredentials): SuiteCredentials {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => (typeof value === 'string' ? value.trim() !== '' : Boolean(value.credentialId))))
}

export function sameCredential(left: SuiteCredentialValue, right: SuiteCredentialValue) {
  return left === right || (typeof left === 'object' && typeof right === 'object' && left.credentialId === right.credentialId)
}
