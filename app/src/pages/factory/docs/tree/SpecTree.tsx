import { useMemo, useState } from 'react'
import { Tree, copyWithToast, toast, type TreeItem, type TreeSection } from '../../../../design-system/index.ts'
import { pageLink } from '../../../../lib/pageLink.ts'
import { KINDS, recordPath } from '../../kit/kinds.ts'
import { tooLong } from '../../kit/limits.ts'
import { editRecord } from '../../kit/useEdits.ts'
import type { DocKind } from '../../kit/spec.ts'
import { addSpec } from './addSpec.ts'
import { archiveSpec } from './archiveSpec.ts'
import { moved, treeOrder, type Branch } from './place.ts'
import { COLLECTION, SECTIONS, type Spec } from './sections.ts'
import { useCounts, type SpecCounts } from './useCounts.ts'
import { useSpecs } from './useSpecs.ts'

type SpecTreeProps = { kind: DocKind; project: string; current?: string | null }

const itemOf = (kind: DocKind, counts: SpecCounts) => function item({ id, record, children }: Branch<Spec>): TreeItem {
  const suggestions = counts.suggestions.get(id) ?? 0
  const comments = counts.comments.get(id) ?? 0
  return {
    id, label: record.title, to: recordPath(kind, record.key), icon: 'docRow',
    counts: [
      { icon: 'edit', count: suggestions, label: suggestions === 1 ? 'suggestion' : 'suggestions' },
      { icon: 'chat', count: comments, label: comments === 1 ? 'comment' : 'comments' },
    ],
    ...(children.length && { children: children.map(item) }),
  }
}

export function SpecTree({ kind, project, current = null }: SpecTreeProps) {
  const { records, sections } = useSpecs(kind, project)
  const counts = useCounts(kind, project)
  const [renaming, setRenaming] = useState<string | null>(null)
  const words = SECTIONS[kind]
  const drawn = useMemo((): TreeSection[] => sections.map(({ id, items }, i) => {
    const { label, add, empty } = words[i]!
    return { id, label, addLabel: add, empty, items: items.map(itemOf(kind, counts)) }
  }), [kind, words, sections, counts])

  const rename = (id: string, title: string) => {
    const problem = tooLong({ title })
    if (problem) toast(problem, { tone: 'error' })
    else editRecord(COLLECTION[kind], id, { title })
  }
  const archive = (record: Spec) => {
    const ids = treeOrder(sections)
    const at = ids.indexOf(record.id)
    const next = records.find(one => one.id === (ids[at + 1] ?? ids[at - 1]))
    archiveSpec(kind, record, { open: record.key === current, next: next?.key ?? null, inside: records.filter(one => one.parent === record.id).length })
  }

  return (
    <Tree id={`factory.${project}.${kind}`} label={KINDS[kind].plural} sections={drawn} selected={records.find(one => one.key === current)?.id ?? null}
      onAdd={({ section, parent }) => void addSpec({ kind, project, section, parent })}
      onRename={rename} renaming={renaming} onRenamingChange={setRenaming}
      onMove={move => { for (const { id, fields } of moved(records, move)) editRecord(COLLECTION[kind], id, fields) }}
      menu={({ id }) => {
        const record = records.find(one => one.id === id)
        const section = sections.find(one => treeOrder([one]).includes(id))
        if (!record || !section) return []
        return [
          { id: 'inside', label: 'Add inside', icon: 'plus', onSelect: () => void addSpec({ kind, project, section: section.id, parent: id }) },
          { id: 'rename', label: 'Rename', icon: 'pencil', shortcut: 'F2', onSelect: () => setRenaming(id) },
          { id: 'link', label: 'Copy link', icon: 'link', onSelect: () => void copyWithToast(pageLink(recordPath(kind, record.key)), 'Link copied') },
          { separator: true },
          { id: 'archive', label: 'Archive', icon: 'folder', onSelect: () => archive(record) },
        ]
      }} />
  )
}
