import { colorForeground } from '../../../tokens/contrast.js'
import { forwardRef } from 'react'
import { choices } from '../../../hooks/choice.js'
import { Icon } from '../../../icons/Icon.jsx'
import { colorName, isHexColor, LABEL_COLORS } from '../../../tokens/palette.js'
import { Inline, Stack } from '../../primitives/Stack/Stack.jsx'
import { Input } from '../Input/Input.jsx'
import './ColorField.css'

export function ColorSwatches({
  label = 'Preset colors', colors = LABEL_COLORS, value = '', onChange, onCommit, disabled, autoFocus, className = '',
}) {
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

// Keep a single draft, including partially typed values. Validation belongs to the form.
export const ColorField = forwardRef(function ColorField({
  colors = LABEL_COLORS, value = '', onChange, disabled, preview, className = '', ...input
}, ref) {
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
