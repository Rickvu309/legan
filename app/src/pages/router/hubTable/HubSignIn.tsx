import type { ReactNode } from 'react'
import { Button, CodeBlock } from '../../../design-system/index.ts'
import { leganCommand } from '../../../lib/agent/fixes.ts'
import { Caption, Dot, Outline, Sprite, at, px } from './HubThings.tsx'
import { shortName } from './tableFacts.ts'
import { signInLayout, type Room, type Shape } from './tableLayout.ts'

export type SignInWay = { by: 'command'; off: boolean } | { by: 'link'; open: () => void; opening: boolean; failed: string | null }

export const signInLead = (name: string, way: SignInWay): { title: string; text: string } => {
  if (way.by === 'link') return { title: 'Sign in to Tailscale', text: `The first sign-in makes your private network, with ${shortName(name)} on it. It belongs to you, not to Legan.` }
  return way.off ? { title: 'Turn the hub back on', text: `The hub on ${shortName(name)} is off. No computer can use its accounts until it’s on again.` }
    : { title: `Turn on the hub on ${shortName(name)}`, text: 'Your computers meet on your own Tailscale network. It belongs to you, not to Legan.' }
}

const PLAN = 'Tailscale’s free plan is for non-commercial use, so for work you need a paid one.'

function FirstStep({ name, way, onBack }: { name: string; way: SignInWay; onBack: () => void }): ReactNode {
  const back = <Button kind="ghost" onClick={onBack}>Back</Button>
  if (way.by === 'link') return (
    <li data-now>
      <b>Approve {name}</b>
      <span>Tailscale opens in a new tab. Sign in or make an account. {PLAN}</span>
      {way.failed && <span className="hubt-failed" role="alert">{way.failed}</span>}
      <div className="hubt-acts"><Button kind="primary" icon="openOut" loading={way.opening} onClick={way.open}>Open Tailscale</Button>{back}</div>
    </li>
  )
  return (
    <li data-now>
      <b>Run this on {name}</b>
      <span>Install Tailscale there and sign in as you. Then open Terminal on it and run this. {PLAN}</span>
      <CodeBlock filename="Terminal" code={leganCommand('hub on')} showCopy />
      <div className="hubt-acts"><span role="status"><Dot tone="pending">Waiting for the hub. This page goes on by itself.</Dot></span>{back}</div>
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
