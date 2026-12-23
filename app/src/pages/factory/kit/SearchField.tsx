import { useRef } from 'react'
import { Icon, IconButton, Input, useHotkey } from '../../../design-system/index.ts'
import './kit.css'

type SearchFieldProps = { label: string; value: string; onChange: (text: string) => void }

export function SearchField({ label, value, onChange }: SearchFieldProps) {
  const field = useRef<HTMLInputElement>(null)
  useHotkey('/', () => {
    field.current?.focus()
    field.current?.select()
  })
  return (
    <div className="fac-find">
      <Icon name="search" />
      <Input ref={field} role="searchbox" value={value} aria-label={label} aria-keyshortcuts="/" placeholder={label} autoComplete="off" spellCheck={false} onChange={event => onChange(event.target.value)}
        onKeyDown={event => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
          event.preventDefault()
          event.stopPropagation()
          if (value) onChange('')
          else event.currentTarget.blur()
        }} />
      {value && <IconButton size="sm" icon="close" label="Clear search" onClick={() => { onChange(''); field.current?.focus() }} />}
    </div>
  )
}
