export const FACTORY_PARTS = [
  'Molecules/Data display/Tag', 'Molecules/Actions/Toolbar', 'Organisms/Layout/Record table', 'Organisms/Layout/Sheet',
  'Organisms/Layout/Side pane', 'Organisms/Layout/Tree', 'Organisms/Overlays/Filter panel',
]
export const A11Y_WIDTHS = {
  playground: () => false,
  factory: title => FACTORY_PARTS.includes(title),
  parts: title => /^(Atoms|Molecules|Organisms|Templates)\//.test(title),
}
export const A11Y_LEFT_OUT = ['components-actions-icon-button--count-at-rest']
export const A11Y_WIDTH = 'parts'

export const leftOutOfA11y = id => A11Y_LEFT_OUT.includes(id)

export function readsA11y({ id, title, playground }, width = A11Y_WIDTH) {
  if (leftOutOfA11y(id)) return false
  return playground || (title.startsWith('Pages/') && title !== 'Pages/Workflows') || title.startsWith('Foundations/') || A11Y_WIDTHS[width](title)
}
