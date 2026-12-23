import { EmptyState, Popover, SidebarItem, Tooltip, useHotkey, usePopover } from '../../../design-system/index.ts'
import { hrefTo } from '../../../lib/router.ts'
import { thingsIn, type HomeRow } from '../home/home.ts'
import { toNeeds } from '../home/toNeeds.ts'
import { firstStop, stepThrough } from './listKeys.ts'
import { modulePath, spoken, type ModuleId } from './paths.ts'

type NeedsYouProps = { project: string; rows: readonly HomeRow[]; nameOf: (module: ModuleId) => string | undefined }

const KEY = 'g n'
const wholePage = { get current() { return document.body } }

export function NeedsYouKey({ project }: { project: string }) {
  useHotkey(KEY, () => {
    const row = document.querySelector<HTMLElement>('.fac-needs')
    if (row?.checkVisibility() && !row.closest('[inert]')) row.click()
    else toNeeds(project)
  }, { within: wholePage })
  return null
}

export function NeedsYou({ project, rows, nameOf }: NeedsYouProps) {
  const list = usePopover<HTMLElement>()
  const count = thingsIn(rows)
  return (
    <>
      <Tooltip label={count ? `${count} ${count === 1 ? 'thing needs' : 'things need'} you` : 'Nothing needs you'} keys={spoken(KEY)} side="right">
        <SidebarItem ref={list.ref} className="fac-needs fac-asks" icon="alert" count={count} countLabel={count === 1 ? 'thing' : 'things'} aria-haspopup="dialog" aria-expanded={list.open}
          onClick={event => {
            if (event.currentTarget.closest('.side-peek')) toNeeds(project)
            else list.toggle()
          }}>Needs you</SidebarItem>
      </Tooltip>
      {list.open && (
        <Popover anchor={list.anchor} onClose={list.close} width={360} label="Needs you" className="fac-queue">
          <h2>Needs you</h2>
          {rows.length ? (
            <ul ref={firstStop} onKeyDown={stepThrough}>
              {rows.map(row => (
                <li key={row.id}>
                  <a href={hrefTo(row.to)} onClick={list.close}>
                    <span>{row.title}</span>
                    <small>{[nameOf(row.module), row.key, row.step].filter(Boolean).join(' / ')}</small>
                  </a>
                </li>
              ))}
              <li className="fac-queue-all"><a href={hrefTo(modulePath(project))} onClick={event => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                event.preventDefault()
                list.close()
                toNeeds(project)
              }}>All on Home</a></li>
            </ul>
          ) : <div ref={firstStop} role="status" tabIndex={0} aria-label="Nothing needs you right now"><EmptyState variant="compact" title="Nothing needs you right now" text="Questions, reviews and approvals show here." /></div>}
        </Popover>
      )}
    </>
  )
}
