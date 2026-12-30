import { useId, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { ActionMenu, Button, Icon, Stack, Text } from '../../design-system/index.ts'
import { navigate } from '../../lib/router.ts'
import { besideOthers } from '../../lib/rights/rights.ts'
import { useStore } from '../../lib/store.ts'
import { SlideRow, documentMenuItems, personOf, requestReview, useRunChangeCount } from '../workspace/documents/index.ts'
import { ProposedIssues } from './ProposedIssues.tsx'
import { fillFields } from './fillFields.ts'
import { KIND, OUTCOME, coverOf, editedFrom, explains, outcomeOf, placeOf, previewLines, resultLine, textVersion } from './resultCard.ts'
import type { Cover, ResultItem } from './resultCard.ts'
import type { Doc, VersionCheck, VersionChecks } from '../../../../shared/index.ts'

const EXPORTS: ReadonlySet<string> = new Set(['word', 'pdf', 'print', 'powerpoint'])

export const exportsOf = (doc: Pick<Doc, 'id' | 'kind'>) => documentMenuItems(doc, { onFill: () => fillFields(doc.id), onPrint: () => navigate(`/document/${doc.id}?view=layout&print=1`) })
  .filter(item => 'id' in item && EXPORTS.has(item.id ?? ''))

export function download(doc: Pick<Doc, 'id' | 'kind'>) {
  const file = exportsOf(doc)[0]
  if (file && 'onSelect' in file) file.onSelect?.()
}

function useRestorer(item: ResultItem) {
  return useStore(s => {
    const by = item.restored ?? item.used
    if (!by || (!by.by && besideOthers(s))) return null
    const { person, name } = personOf(by.by, s.people, s.session.me, s.workspace)
    if (person && person.id === s.session.me) return 'You'
    return person ? name : 'A former member'
  })
}

export function CardHead({ icon, title, line, id, why = null, children }: { icon: string; title: string; line: readonly string[]; id?: string; why?: string | null; children?: ReactNode }) {
  return (
    <div className="ses-doc-head">
      <span className="ses-doc-icon" aria-hidden="true"><Icon name={icon} size={16} /></span>
      <span className="ses-doc-main">
        <span id={id && `${id}-title`} className="ses-doc-title">{title}</span>
        {line.length > 0 && <span id={id && `${id}-line`} className="ses-doc-line">{line.map(part => <span key={part}>{part}</span>)}</span>}
        {why && <span className="ses-doc-why">{why}</span>}
      </span>
      {children && <span className="ses-doc-acts">{children}</span>}
    </div>
  )
}

function Thumbnail({ cover: { slide, count } }: { cover: Cover }) {
  return (
    <div className="ses-doc-page is-deck">
      <span className="ses-doc-slide" data-layout={slide.layout} role="img" aria-label={`First slide: ${slide.title || 'Untitled'}`}>
        <span className="ses-doc-slide-title">{slide.title || 'Untitled'}</span>
        {slide.body && <span className="ses-doc-slide-body">{slide.body}</span>}
      </span>
      <span className="ses-doc-count">{count === 1 ? '1 slide' : `${count} slides`}</span>
    </div>
  )
}

function Preview({ doc }: { doc: Doc }) {
  if (doc.design) return <div className="ses-doc-page is-slides"><SlideRow doc={doc} /></div>
  if (doc.kind === 'deck') {
    const cover = coverOf(doc)
    return cover && <Thumbnail cover={cover} />
  }
  const lines = previewLines(doc)
  return lines.length > 0 && <div className="ses-doc-page"><div className="ses-doc-sheet"><div className="ses-doc-text">{lines.map((line, i) => <p key={i} data-as={line.as}>{line.text}</p>)}</div></div></div>
}

const FEW = 3

function Check({ check }: { check: VersionCheck }) {
  const [open, setOpen] = useState(false)
  const place = placeOf(check)
  return (
    <Stack as="li" gap={0.5}>
      <Text>{check.says}</Text>
      {check.quote
        ? <Button kind="ghost" size="sm" className="ses-source" aria-expanded={open} onClick={() => setOpen(!open)}><span>{place}</span><Icon name={open ? 'chevronUp' : 'chevronDown'} /></Button>
        : <Text size="xs" tone="muted">{place}</Text>}
      {open && <Text as="blockquote" tone="muted">“{check.quote}”</Text>}
    </Stack>
  )
}

function Checks({ checks, version }: { checks: VersionChecks; version: number | null | undefined }) {
  const [all, setAll] = useState(false)
  const entries = checks.ran ? checks.entries : []
  return (
    <Stack className="ses-checks" gap={2}>
      <Text as="h3" size="sm" weight="medium" tone="heading">{version == null ? 'Check before sending' : `Check of version ${version}`}</Text>
      {!checks.ran && <Text>The check didn’t run. Compare the file with your sources before sending.</Text>}
      {checks.ran && !entries.length && <Text>The check found nothing to flag.</Text>}
      {entries.length > 0 && <Stack as="ul" gap={2}>{entries.slice(0, all ? undefined : FEW).map((check, i) => <Check key={i} check={check} />)}</Stack>}
      {entries.length > FEW && <Button size="sm" kind="ghost" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${entries.length}`}</Button>}
    </Stack>
  )
}

const fromControl = (event: MouseEvent) => event.target instanceof Element && !!event.target.closest('button, a, .ses-checks, .ses-proposals, [role="menu"], .action-menu-layer')

export function ResultCard({ item, open = false, onOpen, again = null, refused = null, className = '' }: { item: ResultItem; open?: boolean; onOpen: (id: string) => void; again?: (() => void) | null; refused?: string | null; className?: string }) {
  const id = useId()
  const outcome = outcomeOf(item)
  const doc = useStore(s => s.documents.find(d => d.id === item.id))
  const now = useStore(s => textVersion(s.documentVersions, item.id))
  const made = useStore(s => editedFrom(s.documentVersions, item.id))
  const edited = item.n != null && item.n !== now && item.n === made ? now : null
  const current = item.n == null || item.n === now || edited != null
  const canExport = useStore(() => !!doc && exportsOf(doc).length > 0)
  const exportable = canExport && current && !!doc
  const changes = useRunChangeCount(item.id, OUTCOME[outcome].countsChanges ? item.n : null)
  const restorer = useRestorer(item)
  const why = explains(item)
  const title = item.title || 'Untitled'
  const openIt = () => {
    if ((changes ?? 0) > 0) requestReview(item.id, item.n)
    onOpen(item.id)
  }
  const compare = () => {
    requestReview(item.id, item.n)
    onOpen(item.id)
  }
  const press = (event: MouseEvent) => {
    if (fromControl(event) || String(window.getSelection() ?? '')) return
    openIt()
  }
  return (
    <>
      <article className={'ses-doc is-card is-result' + (open ? ' is-open' : '') + (className ? ' ' + className : '')} data-outcome={outcome}
        aria-labelledby={`${id}-title ${id}-line`} aria-current={open || undefined} onClick={press}>
        <CardHead id={id} icon={KIND[item.kind].icon} title={title} line={resultLine(item, { changes, restorer, edited })} why={why}>
          <Button size="sm" aria-label={`Open ${title}`} onClick={openIt}>Open</Button>
          {exportable && item.checks && <Button size="sm" aria-label={`Download ${title}`} onClick={() => download(doc)}>Download</Button>}
          {exportable && !item.checks && (
            <ActionMenu label={`Export ${title}`} align="end" width={232} items={() => exportsOf(doc)}>
              {props => <Button {...props} size="sm" aria-label={`Export ${title}`}>Export</Button>}
            </ActionMenu>
          )}
          {again && <Button size="sm" kind="ghost" onClick={again}>Ask again</Button>}
        </CardHead>
        {refused && <p className="ses-end-refused" role="alert">{refused}</p>}
        {current && doc && <Preview doc={doc} />}
        {item.checks && <Checks checks={item.checks} version={edited == null ? null : item.n} />}
        {item.proposals && item.n != null && <ProposedIssues document={item.id} n={item.n} proposals={item.proposals} />}
      </article>
      {why && <Button size="sm" kind="ghost" className="ses-doc-act" onClick={compare}>Compare with the current text</Button>}
    </>
  )
}
