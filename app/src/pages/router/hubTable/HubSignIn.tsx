import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Computer } from '../../../../../shared/index.ts'
import { Button, CodeBlock } from '../../../design-system/index.ts'
import { leganCommand } from '../../../lib/agent/fixes.ts'
import { howItUpdates } from '../../../lib/updates/updates.ts'
import { computerPath } from '../moved.ts'
import { StillWaiting } from '../hubWaiting.tsx'
import { ConfirmItsYou } from '../confirmItsYou.tsx'
import { useConfirming } from '../confirming.ts'
import type { OnTailscale } from '../tailscaleAsking.ts'
import { openTailscale, useLink } from '../tailscaleLink.ts'
import { DOWNLOAD_PAGE, MACHINES_PAGE, installOn, type SignInDoes } from '../tailscaleSignIn.ts'
import { Caption, Dot, Outline, Sprite, at, px } from './HubThings.tsx'
import { useKeepsFocus } from './keepsFocus.ts'
import { leadOf } from './needs.ts'
import type { FirstStep } from './planFacts.ts'
import { shortName } from './tableFacts.ts'
import { signInLayout, type Room, type Shape } from './tableLayout.ts'

export type SignInWay =
  | { by: 'link'; on: OnTailscale; computer: Computer }
  | { by: 'step'; step: FirstStep; computer: Computer; press: () => void; busy: boolean }

export const signInLead = (name: string, way: SignInWay): { title: string; text: string } => {
  if (way.by === 'link') return leadOf(way.on.state, shortName(name))
  return { title: `Turn on the hub on ${shortName(name)}`, text: 'Your computers meet on your own private network, made with Tailscale. It’s yours, not Legan’s.' }
}

type PartProps = { on: OnTailscale; computer: Pick<Computer, 'id' | 'name' | 'os'>; quiet?: boolean; children?: ReactNode }

export function SignInPart({ on: { state, view, trouble, press, read }, computer: { id, name, os }, quiet = false, children }: PartProps) {
  const act = view?.act
  const label = view?.label
  const opens = act?.does === 'open'
  const link = useLink(id, opens && !act.confirm ? state?.signIn?.askedAt ?? null : null, read)
  const confirming = useConfirming(!!act?.confirm)
  const title = useRef<HTMLElement>(null)
  const [first] = useState(label)
  useEffect(() => { if (label !== first && !act && document.activeElement === document.body) title.current?.focus({ preventScroll: true }) }, [label, first, act])
  if (!view) return null
  const install = act?.does === 'install' ? installOn(os) : null
  const command = install?.command ?? view.command?.run
  const does: Record<SignInDoes, () => void> = {
    install: () => openTailscale.page(DOWNLOAD_PAGE),
    ask: () => { void press() },
    open: link.failed ? link.again : link.open,
    machines: () => openTailscale.page(MACHINES_PAGE),
  }
  const problem = opens ? link.failed : trouble ?? view.problem
  const again = !!problem && (act?.does === 'ask' || opens)
  const wait = act?.wait ?? (opens && !act.confirm && !link.ready && !link.failed ? 'Getting the link…' : undefined)
  const goOn = async () => {
    confirming.close()
    await read()
    if (act?.does === 'ask') await press()
  }
  const leaves = opens || !!install || act?.does === 'machines'
  return (
    <>
      <b ref={title} tabIndex={-1} role="status">{view.label}</b>
      {view.lines.map(line => <span key={line}>{line}</span>)}
      {install && <span>Open Terminal on {shortName(name)} and run this. {install.after}</span>}
      {problem && <span className="hubt-failed" role="alert">{problem}</span>}
      {command && <CodeBlock filename="Terminal" code={command} showCopy />}
      {view.command && <span>{view.command.after} <code>{view.command.back}</code></span>}
      {(act || view.mark || children) && <div className="hubt-acts">
        {act && <Button kind={install || quiet ? 'secondary' : 'primary'} icon={leaves ? 'openOut' : undefined} disabledReason={wait} aria-label={install ? undefined : again ? `Try again: ${act.label}` : act.label} onClick={act.confirm ? confirming.ask : does[act.does]}>{install ? 'Download page' : again ? 'Try again' : act.words}</Button>}
        {view.mark && <Dot tone={view.mark.tone}>{view.mark.label}</Dot>}
        {children}
      </div>}
      {confirming.open && <ConfirmItsYou why={`Whoever approves ${shortName(name)} adds it to their own network, so do it yourself.`} close={confirming.close} done={() => { void goOn() }} />}
    </>
  )
}

function StepPart({ way: { step: { by, title, says, act, problem }, computer, press, busy }, children }: { way: Extract<SignInWay, { by: 'step' }>; children: ReactNode }) {
  const command = by === 'command'
  return (
    <>
      <b tabIndex={-1} role="status">{title}</b>
      <span className={problem ? 'hubt-failed' : undefined} role={problem ? 'alert' : undefined}>{says}</span>
      {command && <span>{howItUpdates('hub_buttons', computer)}</span>}
      {command && <CodeBlock filename="Terminal" code={leganCommand('hub on')} showCopy />}
      {command && <StillWaiting name={shortName(computer.name)} computer={computer} />}
      <div className="hubt-acts">
        {act && (by === 'open_computer' ? <Button kind="primary" to={computerPath(computer.id)}>{act}</Button> : <Button kind="primary" disabledReason={busy ? 'One moment…' : undefined} onClick={press}>{act}</Button>)}
        {children}
      </div>
    </>
  )
}

function FirstRow({ way, failed, children }: { way: SignInWay; failed: string | null; children: ReactNode }) {
  const keeps = useKeepsFocus<HTMLLIElement>('b[tabindex]')
  return (
    <li data-now data-part={`tailscale:${way.computer.id}`} {...keeps}>
      {way.by === 'link' ? <SignInPart on={way.on} computer={way.computer}>{children}</SignInPart> : <StepPart way={way}>{children}</StepPart>}
      {failed && <span className="hubt-failed" role="alert">{failed}</span>}
    </li>
  )
}

export function HubSignIn({ name, shape, room, way, failed, others, onBack }: { name: string; shape: Shape; room: Room; way: SignInWay; failed: string | null; others: string; onBack: () => void }) {
  const { small, height, hub, drop, slab, caption } = signInLayout(room, shape)
  const short = shortName(name)
  return (
    <div className="hubt-signin" data-small={small || undefined} style={small ? undefined : { minHeight: px(height) }}>
      <div className="hubt-stage" style={{ height: px(height) }}>
        <Outline place={slab} />
        <Caption x={slab.left + (small ? 14 : 24)} y={caption} icon="shield">Your private network starts here</Caption>
        <div className="hubt-thing" data-hub style={at(hub)}>
          <Sprite shape={shape} k={hub.k} on={false} />
          <div className="hubt-under" style={{ top: px(drop), maxWidth: px(slab.right - slab.left - 32) }}><b><span className="hubt-tag" data-later>Hub</span><span>{name}</span></b></div>
        </div>
      </div>
      <ol className="hubt-steps">
        <FirstRow way={way} failed={failed}><Button kind="ghost" onClick={onBack}>Choose another computer</Button></FirstRow>
        <li><b>Your other computers</b><span>{others}</span></li>
        <li><b>Add your AI accounts</b><span>You enter keys on {short}, never in Legan. Anyone who controls {short} can read every prompt sent through it.</span></li>
      </ol>
    </div>
  )
}
