import { colorForeground } from '../../../tokens/contrast.ts'
import { forwardRef, type ForwardedRef, type ReactNode } from 'react'
import { choices } from '../../../hooks/choice.ts'
import { Icon } from '../../../icons/Icon.tsx'
import { colorName, isHexColor, LABEL_COLORS } from '../../../tokens/palette.ts'
import { Inline, Stack } from '../../primitives/Stack/Stack.tsx'
import { Input, type InputProps } from '../Input/Input.tsx'
import './ColorField.css'

export interface ColorSwatchesProps {
  label?: string
  colors?: readonly string[]
  value?: string
  onChange?: (color: string) => void
  onCommit?: (color: string) => void
  disabled?: boolean
  autoFocus?: boolean
  className?: string
}

export function ColorSwatches({
  label = 'Preset colors', colors = LABEL_COLORS, value = '', onChange, onCommit, disabled, autoFocus, className = '',
}: ColorSwatchesProps) {
  const selected = colors.find(color => color.toLowerCase() === value?.toLowerCase())
  const { options, propsFor, onKeyDown } = choices(colors, selected, onChange, true)
  return (
    <Inline className={'color-swatches ' + className} wrap role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {options.map(option => {
        const props = propsFor(option)
        const color = option.id
        const checked = color === selected
        return (
          <button key={color} {...props} className="color-swatch" disabled={disabled} autoFocus={autoFocus && props.tabIndex === 0}
            role="radio" aria-checked={checked} aria-label={colorName(color)} aria-description={color} title={color}
            style={{ color: colorForeground(color), backgroundColor: color }} onClick={() => { props.onClick(); onCommit?.(color) }}>
            {checked && <Icon name="check" size={12} />}
          </button>
        )
      })}
    </Inline>
  )
}

export interface ColorFieldProps extends Omit<InputProps, 'value' | 'onChange'> {
  colors?: readonly string[]
  value?: string
  onChange?: (color: string) => void
  disabled?: boolean
  preview?: ReactNode
  className?: string
}

export const ColorField = forwardRef(function ColorField({
  colors = LABEL_COLORS, value = '', onChange, disabled, preview, className = '', ...input
}: ColorFieldProps, ref: ForwardedRef<HTMLInputElement>) {
  return (
    <Stack gap={3} className={'color-field ' + className}>
      <ColorSwatches colors={colors} value={value} onChange={onChange} disabled={disabled} />
      <Inline gap={2.5} wrap>
        <input className="color-native" type="color" value={isHexColor(value) ? value : colors[0] || LABEL_COLORS[0]}
          aria-label="Pick a color" disabled={disabled} onChange={e => onChange?.(e.target.value.toUpperCase())} />
        <Input className="color-hex" {...input} ref={ref} value={value} disabled={disabled} spellCheck={false}
          autoComplete="off" onChange={e => onChange?.(e.target.value)} />
        {preview}
      </Inline>
    </Stack>
  )
})
