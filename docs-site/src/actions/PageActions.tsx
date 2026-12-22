import { Button, Icon } from '../../../app/src/design-system/index.ts'
import { markdownHref } from '../../scripts/seo.mjs'

const ORIGIN = 'https://docs.legan.app'

export const askUrl = (base: string, url: string) => base + encodeURIComponent(`Read ${ORIGIN}${markdownHref(url)} and answer questions about it.`)

export function PageActions({ url }: { url: string }) {
  const markdown = markdownHref(url)
  return (
    <div className="docs-actions" data-page-actions data-markdown={markdown}>
      <div className="split-btn secondary sm" role="group" aria-label="Page actions">
        <Button kind="secondary" size="sm" icon="copy" className="split-btn-main" data-copy-markdown>
          <span data-copy-label>Copy Markdown</span>
        </Button>
        <Button kind="secondary" size="sm" className="split-btn-menu" aria-label="More page actions" aria-haspopup="menu" aria-expanded="false" aria-controls="docs-actions-menu" data-actions-toggle>
          <Icon name="chevronDown" />
        </Button>
      </div>
      <div id="docs-actions-menu" className="popover menu-popup docs-actions-menu" role="menu" aria-label="Page actions" hidden>
        <a role="menuitem" className="menu-item" href={markdown} target="_blank" rel="noopener">
          <Icon name="documents" />
          <span className="docs-actions-text"><span className="docs-actions-label">View as Markdown</span><span className="docs-actions-hint">Open this page as plain text</span></span>
        </a>
        <a role="menuitem" className="menu-item" href={askUrl('https://claude.ai/new?q=', url)} target="_blank" rel="noopener">
          <Icon name="sparkle" />
          <span className="docs-actions-text"><span className="docs-actions-label">Open in Claude</span><span className="docs-actions-hint">Ask questions about this page</span></span>
        </a>
        <a role="menuitem" className="menu-item" href={askUrl('https://chatgpt.com/?q=', url)} target="_blank" rel="noopener">
          <Icon name="chat" />
          <span className="docs-actions-text"><span className="docs-actions-label">Open in ChatGPT</span><span className="docs-actions-hint">Ask questions about this page</span></span>
        </a>
      </div>
      <span className="docs-visually-hidden" role="status" aria-live="polite" data-copy-status />
    </div>
  )
}
