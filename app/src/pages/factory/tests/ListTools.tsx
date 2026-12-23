import type { ComponentProps, ReactNode } from 'react'
import { Badge, FilterPanel, Icon, IconButton, Input, useHotkey, usePopover } from '../../../design-system/index.ts'
import type { ViewControl } from './view.ts'

type PanelProps = ComponentProps<typeof FilterPanel>

type ListToolsProps = { label: string; control: ViewControl; display: NonNullable<PanelProps['display']>; filters: NonNullable<PanelProps['filters']>; end?: ReactNode }

export function ListTools({ label, control, display, filters, end }: ListToolsProps) {
  const panel = usePopover<HTMLButtonElement>()
  const { view, set, active } = control
  useHotkey('f', panel.show)
  return (
    <div className="tst-tools">
      <label className="tst-search">
        <Icon name="search" />
        <Input size="sm" type="search" aria-label={label} placeholder={label} value={view.search} onChange={e => set({ search: e.target.value })}
          onKeyDown={e => {
            if (e.key !== 'Escape' || !view.search) return
            e.preventDefault()
            e.stopPropagation()
            set({ search: '' })
          }} />
      </label>
      <span className="tst-filter">
        <IconButton ref={panel.ref} icon="filter" kind="secondary" label={active ? `Display and filters, ${active} on` : 'Display and filters'} keys="F" aria-haspopup="dialog" aria-expanded={panel.open} onClick={panel.toggle} />
        {active > 0 && <Badge>{active}</Badge>}
      </span>
      {panel.open && <FilterPanel anchor={panel.anchor} onClose={panel.close} display={display} filters={filters} onClear={() => set({ filters: {} })} onReset={control.reset} />}
      {end && <span className="tst-tools-end">{end}</span>}
    </div>
  )
}

export const Pager = ({ at, of, onStep }: { at: number; of: number; onStep: (by: number) => void }) => (
  <>
    <span className="tst-at">{at + 1} of {of}</span>
    <IconButton icon="chevronUp" label="Previous test case" keys="K" disabled={at <= 0} onClick={() => onStep(-1)} />
    <IconButton icon="chevronDown" label="Next test case" keys="J" disabled={at >= of - 1} onClick={() => onStep(1)} />
  </>
)
