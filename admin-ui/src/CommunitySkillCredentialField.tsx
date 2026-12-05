import type { SuiteCredentialValue } from '../../src/domain/suite-catalog'
import { TextField } from '@heroui/react/textfield'
import { Label } from '@heroui/react/label'
import { TextArea } from '@heroui/react/textarea'
import { Description } from '@heroui/react/description'
import CommunityCredentialPicker from './CommunityCredentialPicker'

/** Skill variables can carry an inline multiline value, including a PEM file. */
export default function CommunitySkillCredentialField({
  label,
  value,
  onChange,
  disabled,
  description,
  placeholder,
  cleared,
  onClear,
}: {
  label: string
  value: SuiteCredentialValue
  onChange: (value: SuiteCredentialValue) => void
  disabled: boolean
  description?: string | undefined
  placeholder?: string | undefined
  cleared?: boolean
  onClear?: (() => void) | undefined
}) {
  const selection = cleared
    ? { mode: 'none' as const }
    : typeof value === 'string'
      ? { mode: 'inline' as const }
      : { mode: 'reference' as const, id: value.credentialId }
  return (
    <fieldset className="page-stack">
      <legend className={selection.mode === 'inline' ? 'sr-only' : undefined}>{label}</legend>
      {selection.mode !== 'inline' && description && <p>{description}</p>}
      <CommunityCredentialPicker
        selection={selection}
        disabled={disabled}
        allowNone={Boolean(onClear)}
        onChange={next => (next.mode === 'none' ? onClear?.() : onChange(next.mode === 'reference' ? { credentialId: next.id } : ''))}
      >
        <TextField
          value={typeof value === 'string' ? value : ''}
          onChange={onChange}
          isDisabled={disabled}
          variant="primary"
          fullWidth
          className="platform-field"
        >
          <Label>{label}</Label>
          <TextArea className="credential-secret-text" rows={2} placeholder={placeholder} autoComplete="off" spellCheck={false} />
          {description && <Description>{description}</Description>}
        </TextField>
      </CommunityCredentialPicker>
    </fieldset>
  )
}
