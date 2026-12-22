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

export function SearchDialog() {
  return (
    <dialog className="docs-search-dialog" aria-label="Search the docs" data-search-dialog>
      <form method="dialog" className="docs-search-form">
        <p className="docs-search-soon">Search is coming soon.</p>
        <button type="submit" className="docs-search-close">Close</button>
      </form>
    </dialog>
  )
}
