import { useMemo, type Ref } from 'react'
import { Button, Callout, Icon, Menu, Skeleton, usePopover } from '../../../../design-system/index.ts'
import { ChangeCounts, FilePath, shortPath } from './parts.tsx'
import { visibleText } from './parse.ts'
import type { ChangesState } from './useChanges.ts'

const MENU_ROWS = 50

const number = (value: number) => value.toLocaleString('en-US')
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase()

function GoToFile({ state }: { state: ChangesState }) {
  const { entries, active, go } = state
  const menu = usePopover<HTMLButtonElement>()
  const names = useMemo(() => menu.open ? entries.map(entry => plain(`${entry.from ?? ''}\n${entry.path}`)) : [], [entries, menu.open])
  const items = (query: string) => {
    const wanted = plain(query)
    const found = entries.filter((_, i) => names[i]?.includes(wanted))
    const at = wanted ? 0 : Math.max(0, Math.min(found.length - MENU_ROWS, found.findIndex(entry => entry.key === active) - 5))
    const shown = found.slice(at, at + MENU_ROWS).map(entry => ({
      id: entry.key,
      label: <FilePath path={entry.path} />,
      ariaLabel: visibleText(shortPath(entry.path)),
      trail: <ChangeCounts added={entry.added} removed={entry.removed} />,
      ...(entry.key === active ? { checked: true, radio: true } : {}),
      onSelect: () => go(entry.key, { open: true }),
    }))
    return found.length > shown.length ? [...shown, { header: `${number(found.length - shown.length)} more. Type to find a file.` }] : shown
  }
  return (
    <>
      <Button ref={menu.ref} kind="ghost" size="sm" disabled={state.patch === 'loading'} aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}>Go to file <Icon name="caretDown" /></Button>
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" width={400} search label="Go to file" placeholder="Find a file…" items={items} />}
    </>
  )
}

export function PaneHead({ state, barRef }: { state: ChangesState; barRef: Ref<HTMLDivElement> }) {
  const { entries, total, patch, setAll, isOpen } = state
  const added = entries.reduce((sum, entry) => sum + (entry.added ?? 0), 0)
  const removed = entries.reduce((sum, entry) => sum + (entry.removed ?? 0), 0)
  const anyOpen = entries.some(isOpen)
  return (
    <div ref={barRef} className="fac-cg-bar">
      <h2 className="fac-cg-total">{total === 1 ? '1 file changed' : `${number(total)} files changed`}</h2>
      <ChangeCounts added={added} removed={removed} />
      {entries.length > 1 && (
        <span className="fac-cg-bar-actions">
          {patch === 'ready' && <Button kind="ghost" size="sm" onClick={() => setAll(!anyOpen)}>{anyOpen ? 'Fold all' : 'Open all'}</Button>}
          <GoToFile state={state} />
        </span>
      )}
    </div>
  )
}

export function PatchNotice({ state, machine, branch }: { state: ChangesState; machine: string; branch: string }) {
  const { entries, total, patch, cut, retry } = state
  if (patch === 'missing') return <Callout size="sm" tone="pending">{entries.length ? 'There is no saved text of these changes. These are the files the computer reported.' : 'There is no saved text of these changes.'}</Callout>
  if (patch === 'failed') {
    return (
      <Callout size="sm" tone="error" role="alert">
        <span>The changes didn’t load.</span>
        <div className="fac-cg-retry"><Button size="sm" onClick={() => retry?.()}>Try again</Button></div>
      </Callout>
    )
  }
  if (patch === 'loading' || !entries.length) return null
  if (!cut) return total > entries.length ? <Callout size="sm" tone="pending">{number(total - entries.length)} more {total - entries.length === 1 ? 'file is' : 'files are'} not listed here. {total - entries.length === 1 ? 'It is' : 'They are'} on {visibleText(machine)}, in {visibleText(branch)}.</Callout> : null
  const whole = entries.filter(entry => entry.shown === 'whole').length
  return (
    <Callout size="sm" tone="pending" className="fac-cg-cut">
      The changes were too large to send in full. {number(whole)} of {number(total)} {total === 1 ? 'file' : 'files'} {whole === 1 ? 'is' : 'are'} shown here. The rest is on {visibleText(machine)}, in {visibleText(branch)}.
    </Callout>
  )
}

export function LoadingLines() {
  return (
    <div className="fac-cg-loading">
      <span role="status" className="sr-only">Loading the changes</span>
      {[62, 84, 48, 71, 90, 36, 66, 54].map(width => <Skeleton key={width} width={`${width}%`} />)}
    </div>
  )
}
