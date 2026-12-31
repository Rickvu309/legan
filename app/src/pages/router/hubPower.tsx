import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type ReactNode, type RefObject } from 'react'
import type { Computer, Hub, HubPowerAction, HubRequests } from '../../../../shared/index.ts'
import { Button, SettingsCard, SettingsRow, confirmDialog } from '../../design-system/index.ts'
import { getState } from '../../lib/store.ts'
import { howItUpdates } from '../../lib/updates/updates.ts'
import { failedText, hubCalls } from './hubCalls.ts'
import { Command, State } from './hubParts.tsx'
import { HUB_ACTIONS, aboutTurningOn, isGoing, isMac, powerOf, turnOffLines } from './hubRequests.ts'

const AGAIN_MS = 1000

export type Asking = {
  answer: HubRequests | null | undefined
  unread: string | null
  held: RefObject<boolean>
  pressed: HubPowerAction | null
  refused: string | null
  read: () => Promise<void>
  ask: (action: HubPowerAction) => Promise<void>
}

export function useHubRequests(machine: string, changed: string): Asking {
  const [answer, setAnswer] = useState<HubRequests | null | undefined>(undefined)
  const [unread, setUnread] = useState<string | null>(null)
  const [pressed, setPressed] = useState<HubPowerAction | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const held = useRef(false)
  const [turn] = useState(() => ({ now: 0 }))
  const read = useCallback(async () => {
    const mine = ++turn.now
    await hubCalls.asking(machine).then(next => {
      if (mine !== turn.now) return
      setAnswer(next)
      setUnread(null)
    }, (error: unknown) => { if (mine === turn.now) setUnread(failedText(error, 'Legan can’t say now what this hub is doing.')) })
  }, [machine, turn])
  useEffect(() => {
    void read()
    return () => { turn.now++ }
  }, [read, changed, turn])
  const going = isGoing(answer?.requests[0])
  useEffect(() => {
    const look = () => { if (!document.hidden) void read() }
    const timer = going ? setInterval(look, AGAIN_MS) : undefined
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', look)
    }
  }, [read, going])
  const ask = async (action: HubPowerAction) => {
    setRefused(null)
    setPressed(action)
    try {
      const request = await hubCalls.ask(machine, action)
      turn.now++
      setAnswer(now => ({ not: now?.not ?? null, requests: [request, ...(now?.requests ?? []).filter(one => one.action !== action)] }))
    } catch (error) {
      setRefused(failedText(error, HUB_ACTIONS[action].failed))
      void read()
    }
    setPressed(null)
  }
  return { answer, unread, held, pressed, refused, read, ask }
}

function useKeepsAwake(computer: Computer | undefined, isOn: boolean): boolean {
  const [answer, setAnswer] = useState<{ asked: string; keeps: boolean } | null>(null)
  const id = computer && isMac(computer.os) && !isOn ? computer.id : null
  const asked = `${id} ${computer?.runnerVersion}`
  useEffect(() => {
    if (id === null) return
    let left = false
    void hubCalls.staysOn(id).then(now => { if (!left) setAnswer({ asked, keeps: now?.changes === true }) }, () => {})
    return () => { left = true }
  }, [id, asked])
  return id !== null && answer?.asked === asked && answer.keeps
}

type PowerProps = { asking: Asking; name: string; computer: Computer | undefined; hub: Hub | undefined }

function PowerRow({ held, state, label, description, children }: { held: RefObject<boolean>; state: string; label: string; description: ReactNode; children: ReactNode }) {
  const text = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    if (held.current && document.activeElement === document.body) text.current?.focus({ preventScroll: true })
  }, [held, state])
  const leaves = ({ relatedTarget }: FocusEvent) => { if (relatedTarget) held.current = false }
  return (
    <SettingsRow className="pc-row" data-part="hub-power" label={<span ref={text} tabIndex={-1}>{label}</span>} description={description} onFocus={() => { held.current = true }} onBlur={leaves}>
      {children}
    </SettingsRow>
  )
}

export function HubPower({ asking: { answer, unread, held, pressed, refused, read, ask }, name, computer, hub }: PowerProps) {
  const on = hub?.on === true
  const keepsAwake = useKeepsAwake(computer, on)
  if (unread && !answer) return (
    <SettingsCard flush>
      <SettingsRow className="pc-row" label="Couldn’t load the buttons for this hub" description={<span role="alert">{unread}</span>}><Button size="sm" onClick={() => { void read() }}>Try again</Button></SettingsRow>
    </SettingsCard>
  )
  if (answer === undefined) return null
  if (answer === null || answer.not === 'not_open' || answer.not === 'windows') return on || !hub ? null : (
    <SettingsCard flush>
      <SettingsRow className="pc-row" label="Turn the hub back on" description={`Run this in Terminal on ${name}.`} />
      <Command name="Terminal" args="on" />
    </SettingsCard>
  )
  if (answer.not === 'too_old') return (
    <SettingsCard flush>
      <SettingsRow className="pc-row" label={on ? 'Turn off the hub' : hub ? 'Turn the hub back on' : 'Turn on the hub'} description={<>
        <span className="pc-line">{`Run this in Terminal on ${name}.`}</span>
        <span className="pc-line">{`Legan there is too old to do it from here. ${howItUpdates('hub_buttons', computer)}`}</span>
      </>} />
      <Command name="Terminal" args={on ? 'off' : 'on'} />
    </SettingsCard>
  )

  const { going, failed, problem, offers } = powerOf(answer, on, name, pressed)
  const offline = answer.not === 'offline' || computer?.status !== 'online'
  const wait = going ? HUB_ACTIONS[going].mark : offline ? `${name} is offline.` : undefined
  const turnOff = () => {
    const { hubs, computers = [], agentRuns = [], agentSessions = [] } = getState()
    const now = hubs?.find(one => one.machine === hub?.machine)
    void confirmDialog({
      title: `Turn off the hub on ${name}?`, confirm: 'Turn off',
      body: now && turnOffLines(now, computers, agentRuns, agentSessions).map(line => <span key={line} className="pc-line">{line}</span>),
      onConfirm: () => { void ask('hub_off') },
    })
  }
  const about = on ? ['Open answers get up to 30 seconds to finish when you restart it or turn it off.'] : aboutTurningOn(computer?.os ?? '', keepsAwake)
  return (
    <SettingsCard flush>
      <PowerRow held={held} state={offers.join()} label={going ? `${HUB_ACTIONS[going].going} on ${name}` : on ? 'The hub is on' : hub ? 'Turn the hub back on' : 'Turn on the hub'} description={<>
        {(offline && !going ? [hub ? `${name} is offline, so Legan can’t change its hub now.` : `${name} is offline. Wake it, or start Legan on it again.`] : about).map(line => <span key={line} className="pc-line">{line}</span>)}
        {!going && (refused ?? problem) && <span className="pc-line pc-problem" role="alert">{refused ?? problem}</span>}
      </>}>
        {going && <State tone="pending" label={HUB_ACTIONS[going].mark} live />}
        {offers.map(action => {
          const { button } = HUB_ACTIONS[action]
          const again = failed === action && !refused
          return <Button key={action} size="sm" disabledReason={wait} aria-label={`${again ? 'Try again: ' : ''}${button} the hub on ${name}`} onClick={() => { if (action === 'hub_off') turnOff(); else void ask(action) }}>{again ? 'Try again' : button}</Button>
        })}
      </PowerRow>
    </SettingsCard>
  )
}
