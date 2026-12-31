import { useState, type ReactNode } from 'react'
import { Button, CodeBlock, Dialog, Icon, Input } from '../../../design-system/index.ts'
import { useKeepsFocus } from './keepsFocus.ts'
import type { CostYes } from './costYes.ts'
import { YesButton } from './YesButton.tsx'
import { NOTHING_TO_DO, hadCount, offerText, type End, type Had, type HadAct, type Keeps, type KeepsAct, type Pay, type Press, type Question } from './moveFacts.ts'
import { shortName } from './tableFacts.ts'

type Offer = Had['offers'][number]

export type Trying = { busy: boolean; failed: string | null }

const IDLE: Trying = { busy: false, failed: null }

const Failed = ({ text }: { text: string | null }) => text ? <p className="hubt-failed" role="alert">{text}</p> : null

const Acts = ({ children }: { children: ReactNode }) => <span className="hubt-row-acts" {...useKeepsFocus<HTMLSpanElement>()}>{children}</span>

function HadRow({ had, onAct, onOffers }: { had: Had; onAct: (had: Had, act: HadAct) => void; onOffers: (had: Had) => void }) {
  const { name, state, says, needs, act, offers } = had
  const isHere = state === 'here'
  return (
    <li data-ok={isHere || undefined} data-late={needs !== null || undefined}>
      <Icon name={isHere ? 'checkCircle' : needs === null ? 'statusTodo' : 'alert'} size={16} />
      <span><b>{name}<span className="sr-only">{isHere ? ', done' : state === 'off' ? '' : ', not done'}</span></b><span>{[`${says}.`, needs].filter(Boolean).join(' ')}</span></span>
      <Acts>
        {offers.length > 0 && <Button size="sm" kind="ghost" aria-label={`Use one that’s there for ${name}`} onClick={() => onOffers(had)}>Use one that’s there</Button>}
        {act && <Button size="sm" aria-label={`${act.label}: ${name}`} onClick={() => onAct(had, act)}>{act.label}</Button>}
      </Acts>
    </li>
  )
}

export type OnUse = (offer: Offer, yes: CostYes | null) => void

type Offered = Pick<Had, 'name' | 'offers'> & { pair: string }

export function OffersDialog({ had, to, trying: { busy, failed }, onUse, onClose }: { had: Offered; to: string; trying: Trying; onUse: OnUse; onClose: () => void }) {
  const [picked, setPicked] = useState<string | null>(had.offers.length === 1 ? had.offers[0]!.id : null)
  const offer = had.offers.find(({ id }) => id === picked)
  const use = offer?.costs ? <YesButton kind="primary" loading={busy} pair={had.pair} account={offer.id} onYes={yes => onUse(offer, yes)}>Use it</YesButton>
    : <Button kind="primary" loading={busy} disabledReason={offer ? undefined : 'Choose an account.'} onClick={() => { if (offer) onUse(offer, null) }}>Use it</Button>
  return (
    <Dialog title={`Use one that’s on ${shortName(to)}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button>{use}</>}>
      <div className="dialog-body hubt-do">
        <fieldset className="hubt-offers">
          <legend>For work that used “{had.name}”</legend>
          {had.offers.map(({ id, name }) => <label key={id}><Input bare type="radio" name="hub-offer" checked={id === picked} onChange={() => setPicked(id)} /><span>{name}</span></label>)}
        </fieldset>
        <div role="status">{offer && offerText(offer, had, to).map(line => <p key={line}>{line}</p>)}</div>
        <Failed text={failed} />
      </div>
    </Dialog>
  )
}

export function AddedDialog({ pair, name, offer, to, trying: { busy, failed }, onUse, onClose }: { pair: string; name: string; offer: Offer; to: string; trying: Trying; onUse: OnUse; onClose: () => void }) {
  const label = shortName(offer.name)
  return (
    <Dialog title={`Use “${label}” for this work?`} onClose={onClose} footer={<><Button onClick={onClose}>Not now</Button><YesButton kind="primary" loading={busy} pair={pair} account={offer.id} onYes={yes => onUse(offer, yes)}>Use {label}</YesButton></>}>
      <div className="dialog-body hubt-do">{offerText(offer, { name }, to).map(line => <p key={line}>{line}</p>)}<Failed text={failed} /></div>
    </Dialog>
  )
}

type HadProps = {
  had: readonly Had[]
  from: string
  to: string
  asOf: string | null
  unread: { text: string; again: () => void } | null
  trying?: Trying
  onAct: (had: Had, act: HadAct) => void
  onUse: (had: Had, offer: Offer, yes: CostYes | null) => Promise<boolean>
}

export function HadPart({ had, from, to, asOf, unread, trying = IDLE, onAct, onUse }: HadProps) {
  const [open, setOpen] = useState<string | null>(null)
  const chosen = had.find(({ id }) => id === open)
  const use = async (one: Had, offer: Offer, yes: CostYes | null) => { if (await onUse(one, offer, yes)) setOpen(null) }
  return (
    <section aria-labelledby="hubt-had">
      <header><h2 id="hubt-had" tabIndex={-1}>What {shortName(from)} had</h2><span role="status">{hadCount(had, to)}</span></header>
      {asOf && <p className="hubt-asof">{asOf}</p>}
      {unread && <div className="hubt-news"><p role="alert">{unread.text}</p><Button size="sm" onClick={unread.again}>Try again</Button></div>}
      {had.length > 0 ? <ul className="hubt-checks" aria-label={`What ${shortName(from)} had`}>{had.map(one => <HadRow key={one.id} had={one} onAct={onAct} onOffers={({ id }) => setOpen(id)} />)}</ul>
        : !unread && <p>{shortName(from)} had no AI accounts. Add one on {shortName(to)}.</p>}
      {!chosen && <Failed text={trying.failed} />}
      {chosen && chosen.offers.length > 0 && <OffersDialog key={chosen.id} had={{ ...chosen, pair: chosen.id }} to={to} trying={trying} onUse={(offer, yes) => { void use(chosen, offer, yes) }} onClose={() => setOpen(null)} />}
    </section>
  )
}

type CodesProps = { text: string; main?: boolean; onInvite: () => void }

export const Codes = ({ text, main = false, onInvite }: CodesProps) => (
  <div className="hubt-move-codes"><Icon name="people" size={16} /><p>{text}</p><Button size="sm" kind={main ? 'primary' : 'secondary'} onClick={onInvite}>Invite a teammate</Button></div>
)

export const Note = ({ icon, text }: { icon: 'computer' | 'people'; text: string }) => <div className="hubt-move-codes"><Icon name={icon} size={16} /><p>{text}</p></div>

export function PressPart({ press: { lines, blocked }, to, main, stay, children, trying: { busy, failed } = IDLE, onMove, onStay, onAgain }: { press: Press; children?: ReactNode; to: string; main: boolean; stay: string | null; trying?: Trying; onMove: () => void; onStay: () => void; onAgain: () => void }) {
  return (
    <div className="hubt-move-press">
      <div id="hubt-press" role="status">{lines.map(line => <p key={line}>{line}</p>)}</div>
      {children}
      <Failed text={failed} />
      <div className="hubt-acts">
        <Button kind={main && !blocked ? 'primary' : 'secondary'} loading={busy} disabledReason={blocked} aria-describedby="hubt-press" onClick={onMove}>Move to {shortName(to)}</Button>
        {stay ? <Button kind="ghost" onClick={onStay}>Stay on {stay}</Button> : <Button kind="ghost" onClick={onAgain}>Choose another computer</Button>}
      </div>
    </div>
  )
}

export function KeepsPart({ id: own = 'hubt-keeps', title, keeps, nothing, main, trying: { busy, failed } = IDLE, onAct, onPay, children }: { id?: string; title: string; keeps: readonly Keeps[]; nothing: boolean; main: boolean; trying?: Trying; onAct: (act: KeepsAct) => void; onPay: (act: Pay, yes: CostYes) => void; children?: ReactNode }) {
  const next = main ? keeps.find(({ asks }) => asks)?.acts.find(({ does }) => does !== 'leave_out' && does !== 'pay' && does !== 'offer' && does !== 'choose') : undefined
  const stays = useKeepsFocus<HTMLElement>('h2')
  return (
    <section aria-labelledby={own} {...stays}>
      <header><h2 id={own} tabIndex={-1}>{title}</h2></header>
      <p role="status">{nothing ? NOTHING_TO_DO : ''}</p>
      {keeps.length > 0 ? (
        <ul className="hubt-checks" aria-labelledby={own}>
          {keeps.map(({ id, says, under, asks, acts }) => (
            <li key={id} data-late={asks || undefined}>
              <Icon name={asks ? 'alert' : 'clock'} size={16} />
              <span><b>{says}</b><span>{under}</span></span>
              <Acts>{acts.map(act => {
                const about = { size: 'sm', disabledReason: busy ? 'One moment…' : undefined, 'aria-label': `${act.label}: ${says}` } as const
                return act.does === 'pay' ? <YesButton key={act.label} {...about} pair={act.pair} account={act.to} also={act.also} onYes={yes => onPay(act, yes)}>{act.label}</YesButton>
                  : <Button key={act.label} {...about} kind={act === next ? 'primary' : act.does === 'leave_out' ? 'ghost' : 'secondary'} onClick={() => onAct(act)}>{act.label}</Button>
              })}</Acts>
            </li>
          ))}
        </ul>
      ) : <p>This page goes on by itself in a moment.</p>}
      <Failed text={failed} />
      {children && <div className="hubt-acts">{children}</div>}
    </section>
  )
}

export function QuestionDialog({ question: { title, lines, button }, danger, trying: { busy, failed } = IDLE, onYes, onClose }: { question: Question; danger: boolean; trying?: Trying; onYes: () => void; onClose: () => void }) {
  return (
    <Dialog title={title} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind={danger ? 'danger' : 'primary'} loading={busy} onClick={onYes}>{button}</Button></>}>
      <div className="dialog-body hubt-do">{lines.map(line => <p key={line}>{line}</p>)}<Failed text={failed} /></div>
    </Dialog>
  )
}

export function EndNote({ open, end: { title, still, codes, unknown, devices, keys }, old, main, trying: { busy, failed } = IDLE, onInvite, onOld, onDone }: { open?: ReactNode; end: End; old: string; main: boolean; trying?: Trying; onInvite: () => void; onOld: () => void; onDone: () => void }) {
  return (
    <div className="hubt-move-end">
      <p role="status">{title}</p>
      {open}
      {still && <div className="hubt-move-codes"><Icon name="alert" size={16} /><p>{still}</p><Button size="sm" onClick={onOld}>See the hub on {old}</Button></div>}
      {codes && <Codes text={codes} main={main} onInvite={onInvite} />}
      {unknown && <Note icon="people" text={unknown} />}
      {devices && <Note icon="computer" text={devices} />}
      {keys && <><p>{keys.text}</p><CodeBlock filename="Terminal" code={keys.command} showCopy /></>}
      <Failed text={failed} />
      <div className="hubt-acts"><Button kind={main && !codes ? 'primary' : 'secondary'} loading={busy} onClick={onDone}>Done</Button></div>
    </div>
  )
}
