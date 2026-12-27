import type { ComponentProps, ReactNode } from 'react'
import { Toolbar, ToolbarButton, ToolbarGroup, ToolbarSelect } from '../../../design-system/index.ts'
import type { Editor } from '../../workspace/documents/index.ts'

export type Bar = Parameters<NonNullable<ComponentProps<typeof Editor>['controls']>>[0]

type Kind = Parameters<NonNullable<Bar>['run']['turn']>[0]

const STYLES: { value: Kind; label: string }[] = [
  { value: 'p', label: 'Text' },
  { value: 'h1', label: 'Heading 1' },
  { value: 'h2', label: 'Heading 2' },
  { value: 'h3', label: 'Heading 3' },
  { value: 'quote', label: 'Quote' },
  { value: 'callout', label: 'Callout' },
]

const STYLED = new Set<string | null>(STYLES.map(one => one.value))

export function FormatBar({ bar, end }: { bar: Bar; end?: ReactNode }) {
  const view = bar?.view
  const run = bar?.run
  const marks = !view || view.plain
  const style = view && STYLED.has(view.kind) ? view.kind! : 'p'
  const turned = (kind: Kind) => view?.kind === kind
  return (
    <Toolbar label="Formatting" end={end}>
      <ToolbarGroup label="History">
        <ToolbarButton icon="undo" label="Undo" keys="⌘Z" disabled={!view?.canUndo} onClick={() => run?.undo()} />
        <ToolbarButton icon="redo" label="Redo" keys="⌘⇧Z" disabled={!view?.canRedo} onClick={() => run?.redo()} />
      </ToolbarGroup>
      <ToolbarGroup label="Text">
        <ToolbarButton icon="bold" label="Bold" keys="⌘B" pressed={!!view?.marks.includes('b')} disabled={marks} onClick={() => run?.mark('b')} />
        <ToolbarButton icon="italic" label="Italic" keys="⌘I" pressed={!!view?.marks.includes('i')} disabled={marks} onClick={() => run?.mark('i')} />
        <ToolbarButton icon="underline" label="Underline" keys="⌘U" pressed={!!view?.marks.includes('u')} disabled={marks} onClick={() => run?.mark('u')} />
        <ToolbarButton icon="strikethrough" label="Strikethrough" keys="⌘⇧X" pressed={!!view?.marks.includes('s')} disabled={marks} onClick={() => run?.mark('s')} />
        <ToolbarButton icon="link" label="Link" keys="⌘K" pressed={!!view?.link} disabled={marks} onClick={() => run?.link()} />
      </ToolbarGroup>
      <ToolbarGroup label="Style" keep>
        <ToolbarSelect label="Style" value={style} options={STYLES} width={124} onChange={value => run?.turn(value as Kind)} />
      </ToolbarGroup>
      <ToolbarGroup label="Lists">
        <ToolbarButton icon="bullets" label="Bulleted list" keys="⌘⇧8" pressed={turned('li')} disabled={!run} onClick={() => run?.turn('li')} />
        <ToolbarButton icon="numbers" label="Numbered list" keys="⌘⇧9" pressed={turned('ol')} disabled={!run} onClick={() => run?.turn('ol')} />
        <ToolbarButton icon="checklist" label="Checklist" keys="⌘⇧7" pressed={turned('check')} disabled={!run} onClick={() => run?.turn('check')} />
      </ToolbarGroup>
      <ToolbarGroup label="Insert">
        <ToolbarButton icon="code" label="Code block" keys="⌘⇧\" pressed={turned('code')} disabled={!run} onClick={() => run?.turn('code')} />
        <ToolbarButton icon="grid" label="Table" disabled={!run} onClick={() => run?.table()} />
        <ToolbarButton icon="picture" label="Picture" disabled={!run} onClick={() => run?.picture()} />
      </ToolbarGroup>
    </Toolbar>
  )
}
