import type { ComponentProps } from 'react'
import type { SuiteCredentialValue } from '../../src/domain/suite-catalog'
import CommunityField from './CommunityField'
import CommunityCredentialPicker from './CommunityCredentialPicker'
import CommunitySkillCredentialField from './CommunitySkillCredentialField'

export default function CommunityServiceField({
  multiline = false,
  value,
  onChange,
  ...field
}: Omit<ComponentProps<typeof CommunityField>, 'value' | 'onChange'> & {
  multiline?: boolean
  value: SuiteCredentialValue
  onChange: (value: SuiteCredentialValue) => void
}) {
  if (multiline && field.type === 'password') {
    return (
      <CommunitySkillCredentialField label={field.label} disabled={Boolean(field.disabled)} description={field.description} value={value} onChange={onChange} />
    )
  }
  if (field.type === 'password') {
    const selection = typeof value === 'string' ? { mode: 'inline' as const } : { mode: 'reference' as const, id: value.credentialId }
    return (
      <fieldset className="page-stack">
        <legend className={selection.mode === 'inline' ? 'sr-only' : undefined}>{field.label}</legend>
        <CommunityCredentialPicker
          selection={selection}
          disabled={Boolean(field.disabled)}
          onChange={next => onChange(next.mode === 'reference' ? { credentialId: next.id } : '')}
        >
          <CommunityField {...field} value={typeof value === 'string' ? value : ''} onChange={onChange} />
        </CommunityCredentialPicker>
      </fieldset>
    )
  }
  return <CommunityField {...field} value={typeof value === 'string' ? value : ''} onChange={onChange} />
}
