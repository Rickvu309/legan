// These are values saved with records. A chosen label or avatar color must stay
// the same in both themes and round-trip through the browser's color input.
const colors = {
  Jade: '#43987C', Apricot: '#CD8654', Rose: '#BA6666', Gray: '#8A8F95',
  Teal: '#367E91', Lavender: '#9C77C5', Blue: '#7394B8', Ochre: '#96733E',
  Gold: '#D4A72C', Cornflower: '#5B8DEF', Pink: '#E57AA5', Slate: '#647572',
  Brown: '#92653F', Violet: '#68628B', Marine: '#407087',
}

export const LABEL_COLORS = [
  colors.Jade, colors.Apricot, colors.Rose, colors.Gray, colors.Teal, colors.Lavender,
  colors.Blue, colors.Ochre, colors.Gold, colors.Cornflower, colors.Pink, colors.Slate,
]
export const AVATAR_COLORS = [
  colors.Slate, colors.Brown, colors.Violet, colors.Marine, colors.Jade,
  colors.Rose, colors.Apricot, colors.Blue, colors.Lavender, colors.Gray,
]
export const isHexColor = value => /^#[0-9a-f]{6}$/i.test(value)
const colorNames = new Map(Object.entries(colors).map(([name, value]) => [value, name]))
export const colorName = value => colorNames.get(value.toUpperCase()) || value
