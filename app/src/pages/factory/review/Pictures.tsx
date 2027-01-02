import { useEffect, useRef, useState } from 'react'
import type { NoPictures, PagePictures, SpecPin, WorkPages } from '../../../../../shared/index.ts'
import { Button, Dialog, Icon, IconButton, Menu, SegmentedControl, usePopover } from '../../../design-system/index.ts'
import { CopyCommand } from '../kit/CopyCommand.tsx'
import { VisibleText } from './changes/parts.tsx'
import { Beside } from './Beside.tsx'
import { Compare, type Spot } from './Compare.tsx'
import { shelf, type Shelf } from './shelf.ts'
import { useDesigns } from './useDesigns.ts'
import './pictures.css'

type View = 'wide' | 'phone'

type Against = 'before' | 'design'

const SMALL_SCREEN = '(max-width: 640px)'

const NONE: Record<NoPictures, string> = {
  no_page: 'No pictures: this build changed no web page.',
  no_browser: 'No pictures: Legan found no browser it can use on the computer that built this. Install Chrome or Chromium there.',
  no_mac_browser: 'No pictures yet: on a Mac, Legan needs the small browser of Playwright, because Chrome and Edge can’t run inside the safety sandbox. To add it, run this on that Mac:',
  no_sandbox: 'No pictures: the computer that built this can’t start its safety sandbox.',
  not_here: 'No pictures: Legan doesn’t take them on a shared computer yet.',
  not_served: 'No pictures: this site couldn’t be shown.',
  same: 'No pictures: the pages that use these files look the same as before.',
  failed: 'No pictures: taking them didn’t work this time.',
}

const COMMANDS: Partial<Record<NoPictures, string>> = { no_mac_browser: 'npx playwright install --only-shell chromium' }

const nameOf = ({ path }: PagePictures): string => path || 'Front page'

function notesOf(page: PagePictures, view: View): string[] {
  const { before, after } = page[view]
  return [
    page.stuck && 'This page never came to rest, so a picture is missing.',
    page.empty && 'This page came out empty. If it needs a build step, whoever set up the repository can add the command that serves it, with --serve.',
    page.same && 'This page looks the same as before.',
    page.unbuilt ? 'There’s no picture from before, because the site from before couldn’t be built.' : after && !before && !page.stuck && 'This page is new.',
    page.late && 'This page was still loading when its picture was taken.',
    page.outside && 'Fonts and pictures from other sites don’t show, because this runs without the internet.',
    (before?.cut || after?.cut) && 'Only the top of this long page is shown.',
  ].filter(note => typeof note === 'string')
}

function PagePicker({ shown, page, pick }: { shown: readonly PagePictures[]; page: PagePictures; pick: (page: PagePictures) => void }) {
  const menu = usePopover<HTMLButtonElement>()
  if (shown.length < 2) return <h2 className="type-section fac-pic-name" title={nameOf(page)}>{nameOf(page)}</h2>
  return (
    <>
      <Button ref={menu.ref} kind="ghost" size="sm" className="fac-pic-pick" aria-haspopup="menu" aria-expanded={menu.open} aria-label={`Page: ${nameOf(page)}`} onClick={menu.toggle}><span>{nameOf(page)}</span> <Icon name="caretDown" /></Button>
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="start" width={300} label="Changed pages" items={shown.map(item => ({ id: item.path, label: nameOf(item), checked: item === page, radio: true, onSelect: () => pick(item) }))} />}
    </>
  )
}

const filesOf = (page: PagePictures, view: View) => [page[view].after, page[view].before].flatMap(shot => shot ? [shot.file] : [])

async function fetchAhead(page: PagePictures, view: View, stock: Shelf) {
  try {
    await Promise.all(filesOf(page, view).map(stock.load))
    await Promise.all(filesOf(page, view === 'wide' ? 'phone' : 'wide').map(stock.load))
  } catch {
    return
  }
}

function Shown({ shown, more, used, head, blueprint }: { shown: readonly PagePictures[]; more: number; used: string | undefined; head: string | null; blueprint: SpecPin }) {
  const [picked, setPicked] = useState(shown[0]!.path)
  const page = shown.find(({ path }) => path === picked) ?? shown[0]!
  const [view, setView] = useState<View>(() => matchMedia(SMALL_SCREEN).matches ? 'phone' : 'wide')
  const [chosen, setChosen] = useState<Against | null>(null)
  const [large, setLarge] = useState(false)
  const designs = useDesigns(blueprint)
  const [stock] = useState(shelf)
  const spot = useRef<Spot>({ y: 0, shot: null, split: 50 })
  useEffect(() => () => stock.clear(), [stock])
  useEffect(() => void fetchAhead(page, view, stock), [page, view, stock])
  const pick = (next: PagePictures) => {
    Object.assign(spot.current, { y: 0, shot: null })
    setPicked(next.path)
  }
  const shots = page[view]
  const notes = notesOf(page, view)
  const shared = { name: nameOf(page), spot, stock }
  const built = shots.after
  const against = built && designs.length ? chosen ?? (shots.before ? 'before' : 'design') : 'before'
  const picture = (here: { shown: boolean; large?: boolean }) => built && against === 'design'
    ? <Beside key={`${page.path} ${view} design`} designs={designs} built={built} {...shared} {...here} />
    : <Compare key={`${page.path} ${view}`} shots={shots} {...shared} {...here} />
  const choice = built && designs.length > 0 && <SegmentedControl variant="inset" label="Compare with" value={against} onChange={next => setChosen(next as Against)} options={[{ id: 'before', label: shots.before ? 'Before' : 'Page only' }, { id: 'design', label: 'Design' }]} />
  const sizes = <SegmentedControl variant="inset" label="Screen" value={view} onChange={next => setView(next as View)} options={[{ id: 'wide', label: 'Wide' }, { id: 'phone', label: 'Phone' }]} />
  return (
    <section className="fac-pics" aria-label="Pictures of the page">
      <div className="fac-pic-head">
        <PagePicker shown={shown} page={page} pick={pick} />
        <div className="fac-pic-acts">{sizes}<IconButton icon="expand" label="Open large" onClick={() => setLarge(true)} /></div>
      </div>
      {built || shots.before ? picture({ shown: !large }) : <div className="fac-pic-frame is-empty">No picture of this page</div>}
      {built && <div className="fac-pic-head fac-pic-foot"><p>{head ? `Taken from commit ${head.slice(0, 7)}` : 'Taken'}, {built.width} pixels wide{used && <>. {used}</>}</p>{choice}</div>}
      {(notes.length > 0 || more > 0) && <div className="fac-pic-notes">{notes.map(note => <p key={note}>{note}</p>)}{more > 0 && <p>{more} more changed {more === 1 ? 'page isn’t' : 'pages aren’t'} shown.</p>}</div>}
      {large && (
        <Dialog title={nameOf(page)} width="100%" top={16} className="fac-pic-dialog" onClose={() => setLarge(false)}>
          <div className="fac-pic-head">{choice}{sizes}</div>
          {picture({ shown: true, large: true })}
        </Dialog>
      )}
    </section>
  )
}

function NotShown({ pages }: { pages: Extract<WorkPages, { none: NoPictures }> }) {
  const command = COMMANDS[pages.none]
  return (
    <div className="fac-pic-none">
      <p>{NONE[pages.none] ?? NONE.failed}</p>
      {pages.none === 'not_served' && <p>{pages.used && <>Legan ran <code>{pages.used}</code>. </>}{pages.said && <>It said: <VisibleText text={pages.said} /> </>}To use another command, whoever set up the repository can add it again with <code>--serve</code>.</p>}
      {command && <CopyCommand command={command} />}
    </div>
  )
}

export function Pictures({ pages, head, blueprint }: { pages: WorkPages; head: string | null; blueprint: SpecPin }) {
  if ('shown' in pages) return pages.shown.length ? <Shown shown={pages.shown} more={pages.more ?? 0} used={pages.used} head={head} blueprint={blueprint} /> : null
  return <NotShown pages={pages} />
}
