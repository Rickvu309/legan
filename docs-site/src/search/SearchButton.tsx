import { Icon, Kbd } from '../../../app/src/design-system/index.ts'

export function SearchButton() {
  return (
    <button type="button" className="docs-search-button" data-search-open aria-haspopup="dialog" aria-keyshortcuts="Meta+K Control+K">
      <Icon name="search" />
      <span className="docs-search-label">Search docs</span>
      <span className="docs-search-keys" aria-hidden="true"><Kbd><>⌘</></Kbd><Kbd>K</Kbd></span>
    </button>
  )
}
