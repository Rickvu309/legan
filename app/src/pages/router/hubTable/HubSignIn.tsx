import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Computer } from '../../../../../shared/index.ts'
import { Button, CodeBlock } from '../../../design-system/index.ts'
import { leganCommand } from '../../../lib/agent/fixes.ts'
import { howItUpdates } from '../../../lib/updates/updates.ts'
import { StillWaiting } from '../hubWaiting.tsx'
import { ConfirmItsYou } from '../confirmItsYou.tsx'
import { useConfirming } from '../confirming.ts'
import type { OnTailscale } from '../tailscaleAsking.ts'
import { openTailscale, useLink } from '../tailscaleLink.ts'
import { DOWNLOAD_PAGE, MACHINES_PAGE, PLAN, installOn, type SignInDoes } from '../tailscaleSignIn.ts'
import { Caption, Dot, Outline, Sprite, at, px } from './HubThings.tsx'
import { leadOf } from './needs.ts'
import { shortName } from './tableFacts.ts'
import { signInLayout, type Room, type Shape } from './tableLayout.ts'

export type SignInWay =
  | { by: 'command'; name: string; computer: Computer | undefined; old: boolean; note: string | null }
  | { by: 'press'; press: () => void; going: string | null; again: boolean; problem: string | null; wait: string | undefined; note: string | null }
  | { by: 'link'; on: OnTailscale; computer: Computer }

export const signInLead = (name: string, way: SignInWay): { title: string; text: string } => {
  if (way.by === 'link') return leadOf(way.on.state, shortName(name))
  return { title: `Turn on the hub on ${shortName(name)}`, text: 'Your computers meet on your own Tailscale network. It belongs to you, not to Legan.' }
}

type PartProps = { on: OnTailscale; computer: Pick<Computer, 'id' | 'name' | 'os'>; children?: ReactNode }

export function SignInPart({ on: { state, view, trouble, press, read }, computer: { id, name, os }, children }: PartProps) {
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
        {act && <Button kind={install ? 'secondary' : 'primary'} icon={leaves ? 'openOut' : undefined} disabledReason={wait} aria-label={install ? undefined : again ? `Try again: ${act.label}` : act.label} onClick={act.confirm ? confirming.ask : does[act.does]}>{install ? 'Download page' : again ? 'Try again' : act.words}</Button>}
        {view.mark && <Dot tone={view.mark.tone}>{view.mark.label}</Dot>}
        {children}
      </div>}
      {confirming.open && <ConfirmItsYou why={`Whoever approves ${shortName(name)} decides whose network it joins.`} close={confirming.close} done={() => { void goOn() }} />}
    </>
  )
}

function FirstStep({ name, way, onBack }: { name: string; way: SignInWay; onBack: () => void }): ReactNode {
  const back = <Button kind="ghost" onClick={onBack}>Back</Button>
  if (way.by === 'link') return <li data-now data-part={`tailscale:${way.computer.id}`}><SignInPart on={way.on} computer={way.computer}>{back}</SignInPart></li>
  if (way.by === 'press') return (
    <li data-now>
      <b>Turn it on</b>
      <span>{way.note ?? `Tailscale has to run on ${name}, signed in as you.`} {PLAN}</span>
      {way.problem && <span className="hubt-failed" role="alert">{way.problem}</span>}
      <div className="hubt-acts"><Button kind="primary" disabledReason={way.going ?? way.wait} onClick={way.press}>{way.going ?? (way.again ? 'Try again' : 'Turn on')}</Button>{back}</div>
      {way.wait && <span role="status">{way.wait} Wake it, or start Legan on it again.</span>}
    </li>
  )
  return (
    <li data-now>
      <b>Run this on {name}</b>
      {way.old && <span>Legan there is too old to turn it on from here. {howItUpdates('hub_buttons', way.computer)}</span>}
      <span>{way.note ? `${way.note} Open` : 'Install Tailscale there and sign in as you. Then open'} Terminal on it and run this. {PLAN}</span>
      <CodeBlock filename="Terminal" code={leganCommand('hub on')} showCopy />
      <StillWaiting name={way.name} computer={way.computer} />
      <div className="hubt-acts"><span>This page goes on by itself.</span>{back}</div>
    </li>
  )
}

export function HubSignIn({ name, shape, room, way, onBack }: { name: string; shape: Shape; room: Room; way: SignInWay; onBack: () => void }) {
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
        <FirstStep name={short} way={way} onBack={onBack} />
        <li><b>Approve your other computers</b><span>One click for each, with the same Tailscale account.</span></li>
        <li><b>Add your AI accounts</b><span>You enter keys on {short}, never in Legan. Whoever controls {short} can read every prompt sent through it.</span></li>
      </ol>
    </div>
  )
}
