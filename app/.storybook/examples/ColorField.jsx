import { useState } from 'react'
import { Chip, ColorField, Field, LABEL_COLORS, isHexColor } from '../../src/design-system'

export default function LabelColor() {
  const [color, setColor] = useState(LABEL_COLORS[0])
  const valid = isHexColor(color)
  return (
    <Field label="Label color" error={!valid && 'Enter # and six hex digits.'}>
      <ColorField value={color} onChange={setColor}
        preview={<Chip dot={valid ? color : undefined}>Design</Chip>} />
    </Field>
  )
}
