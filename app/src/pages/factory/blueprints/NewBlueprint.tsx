import { useState } from 'react'
import { toast } from '../../../design-system/index.ts'
import { getState } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { factoryApi } from '../api.ts'
import { projectHere, type ComposeLinks } from '../kit/compose.ts'
import { ComposerChip, NewRecord, openComposer, useNewRecord } from '../kit/NewRecord.tsx'
import { useRecords } from '../kit/useEdits.ts'

type Extra = { requirements: string[] }

export function openNewBlueprint({ project = projectHere(), requirements }: ComposeLinks = {}): void {
  if (!getState().projects.length) {
    toast('A blueprint belongs to a project. Create a project first.', { action: 'New project', onAction: () => actions.newProject?.() })
    return
  }
  openComposer(close => <NewBlueprint project={project} requirements={requirements} close={close} />)
}

function NewBlueprint({ project, requirements, close }: { project: string | null; requirements: string[] | undefined; close: () => void }) {
  const all = useRecords('requirements')
  const linked = (extra: Extra, at: string | null) => all.filter(r => r.project === at && extra.requirements.includes(r.id))
  const [carried] = useState(() => (requirements?.length === 1 && all.find(r => r.id === requirements[0])?.title) || '')
  const form = useNewRecord<Extra>({
    kind: 'blueprint', project, carried, extra: { requirements: [] }, ...(requirements && { chosen: { requirements } }), close,
    send: (input, extra) => factoryApi().createBlueprint({ ...input, requirements: linked(extra, input.project).map(r => r.id) }),
  })
  const { extra, project: at } = form.draft
  const chosen = linked(extra, at)
  const here = all.filter(r => r.project === at)
  const toggle = (id: string) => form.setExtra({ requirements: extra.requirements.includes(id) ? extra.requirements.filter(one => one !== id) : [...extra.requirements, id] })
  return (
    <NewRecord form={form} placeholder="How will it be built?" chips={(
      <ComposerChip icon="docRow" label={chosen.length > 2 ? `${chosen.length} requirements` : chosen.map(r => r.key).join(', ') || 'Requirements'} on={chosen.length > 0} menuLabel="Requirements" width={340} search={here.length > 0}
        items={here.length ? here.map(r => ({ id: r.id, label: `${r.key} ${r.title}`, checked: extra.requirements.includes(r.id), keepOpen: true, onSelect: () => toggle(r.id) }))
          : [{ id: 'none', label: at ? 'No requirement in this project' : 'Choose a project first', disabled: true }]} />
    )} />
  )
}
