import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Dialog, Icon, SegmentedControl, SettingsCard, SettingsRow, Spinner, Stack, Text, openDialog } from '../../design-system/index.ts'
import { getState, useStore } from '../../lib/store.ts'
import { setComputer } from '../../lib/agent/computer.ts'
import { api } from '../../lib/remote/index.ts'
import type { ApiError } from '../../lib/remote/index.ts'
import { useTimePassed } from '../../lib/timePassed/useTimePassed.ts'
import type { Computer } from '../../../../shared/index.ts'
import { ComputerList, CopyMark, useCopy } from './computerList.tsx'
import { ON_WINDOWS, installAdvice, isWindows } from './computerFacts.ts'
import { alreadyThere, firstComputers, joinEnds, noticeNew, watchPairing, type Arrivals, type Pairing } from './pairing.ts'
import { takesDefault } from './workRoutes.ts'

const SYSTEMS = [
  { id: 'unix', label: 'macOS / Linux', caption: 'Paste into Terminal and press Enter.' },
  { id: 'windows', label: 'Windows', caption: `Paste into PowerShell and press Enter. Open it normally, not as administrator. ${ON_WINDOWS}.` },
]
const LIKE_COMMAND: Record<string, string> = {
  unix: 'curl -fsSL https://legan.app/install.sh | LEGAN_CODE=XXXXXXXX bash',
  windows: "$env:LEGAN_CODE='XXXXXXXX'; irm https://legan.app/install.ps1 | iex",
}
type PairingState = { pairing: Pairing | null; error: ApiError | null; retry: () => void }

const BY_ID = Object.fromEntries(SYSTEMS.map(s => [s.id, s]))
const ownSystem = (): string => {
  const browser: Navigator & { userAgentData?: { platform?: string } } = navigator
  return /^win/i.test(browser.userAgentData?.platform || browser.platform || '') ? 'windows' : 'unix'
}
const NONE: Computer[] = []

function usePairing(joined = false): PairingState {
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => joined ? undefined : watchPairing(document, () => api().machines.pairingCode(), setPairing, setError), [attempt, joined])
  return { pairing, error, retry: () => { setError(null); setAttempt(n => n + 1) } }
}

function CommandRow({ command, until }: { command: string; until: number }) {
  const [copied, copy] = useCopy(command)
  return (
    <>
      <Button kind="ghost" className={'ac-cmd' + (copied ? ' copied' : '')} onClick={() => { if (Date.now() < until) void copy() }}>
        <span className="sr-only">Copy command: </span>
        <code className="ac-cmd-text">{command}</code>
        <CopyMark copied={copied} />
      </Button>
      <span className="sr-only" role="status">{copied ? 'Copied' : ''}</span>
    </>
  )
}

function Command({ system, pairing, error, retry }: PairingState & { system: string }) {
  const command = pairing?.commands[system]
  const failed = error && !command
  return (
    <Stack gap={2}>
      {command && pairing ? <CommandRow key={command} command={command} until={pairing.until} />
        : failed ? (
          <div className="ac-cmd-box" role="alert">
            <span className="ac-cmd-error">Couldn’t get a command. {error.message && !error.wordless ? error.message : 'Legan couldn’t make one right now.'}</span>
            <Button kind="ghost" size="sm" onClick={retry}>Try again</Button>
          </div>
        ) : <div className="ac-cmd-box is-wait"><code className="ac-cmd-text" aria-hidden="true">{LIKE_COMMAND[system]}</code><Spinner size="sm" label="Getting a command" /></div>}
      <Text as="p" variant="caption" tone="muted" className={failed ? 'ac-hold' : undefined} aria-hidden={failed || undefined}>{BY_ID[system]!.caption}</Text>
    </Stack>
  )
}

const clock = (ms: number): string => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function Expiry({ until }: { until: number | undefined }) {
  const [, setTick] = useState(0)
  useEffect(() => {
    const tick = setInterval(() => setTick(n => n + 1), 1000)
    return () => clearInterval(tick)
  }, [])
  if (!until) return <span className="ac-foot-note" />
  const left = until - Date.now()
  return <span className="ac-foot-note">{left > 0 ? `Works once. Expires in ${clock(left)}` : null}</span>
}

export function AddComputer({ close }: { close: () => void }) {
  const listed = useStore(s => s.computers) ?? NONE
  const [known] = useState(() => new Set(listed.map(c => c.id)))
  const [system, setSystem] = useState(ownSystem)
  const subId = useId()
  const joined = listed.find(c => !known.has(c.id))
  const pairing = usePairing(!!joined)
  const joinedId = joined?.id
  const takesWork = !!joined && !isWindows(joined)
  const done = useRef<HTMLElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const showJoined = () => body.current?.querySelector('.pc-join')?.scrollIntoView({ block: 'nearest' })
  useEffect(() => {
    if (!joinedId) return
    if (takesWork && takesDefault(getState().computer, getState().computers ?? NONE)) setComputer({ machine: joinedId })
    showJoined()
    done.current?.focus()
  }, [joinedId, takesWork])
  return (
    <Dialog onClose={close} width={560} title="Add computer" describedBy={subId}
      footer={<>
        {!joined && <Expiry until={pairing.pairing?.until} />}
        <Button ref={done} kind={joined ? 'primary' : 'secondary'} onClick={close}>Done</Button>
      </>}>
      <div ref={body} className="dialog-body" onTransitionEnd={event => { if (joined && event.propertyName === 'grid-template-rows') showJoined() }}>
        <Stack gap={4}>
          <Text as="p" id={subId} tone="muted" className="ac-sub">{installAdvice()}</Text>
          <SegmentedControl label="System" variant="inset" fill options={SYSTEMS} value={system} onChange={setSystem} />
          <Command system={system} {...pairing} />
          <ComputerList computers={listed.filter(c => known.has(c.id))} joining joined={joined} stalled={!!pairing.error && !pairing.pairing} />
        </Stack>
      </div>
    </Dialog>
  )
}

const NO_ARRIVALS: Arrivals = new Map()

function useFirstComputers() {
  const computers = useStore(s => s.computers)
  const [known, setKnown] = useState<Arrivals | null>(null)
  const arrivals = !computers ? known : known ? noticeNew(known, computers, Date.now()) : alreadyThere(computers)
  if (arrivals !== known) setKnown(arrivals)
  const now = useTimePassed(joinEnds(arrivals ?? NO_ARRIVALS))
  return firstComputers(computers ?? NONE, arrivals ?? NO_ARRIVALS, now.getTime())
}

export function ConnectComputer({ children }: { children: (connected: boolean, computer: ReactNode) => ReactNode }) {
  const listed = useStore(s => s.computers) ?? NONE
  const { ready, joining, windows, waiting } = useFirstComputers()
  const shown = ready ?? joining
  const joinedId = (shown ?? waiting.find(c => !isWindows(c)))?.id
  const [had] = useState(!!joinedId)
  useEffect(() => { if (joinedId && !had) setComputer({ machine: joinedId }) }, [joinedId, had])
  return children(!!ready, shown ? <ComputerList joining joined={shown} /> : (
    <Stack gap={4}>
      {waiting.length > 0 && <NotConnectedYet computers={waiting} />}
      {windows && <ComputerList joining joined={windows} />}
      <CommandToJoin key={listed.length} />
    </Stack>
  ))
}

function NotConnectedYet({ computers }: { computers: Computer[] }) {
  return (
    <div role="status">
      <SettingsCard flush className="pc-list">
        {computers.map(c => <SettingsRow key={c.id} className="pc-device" icon={<Icon name="computer" size={16} />} label={c.name} description="Not connected yet. Start Legan on it, or run this new command there." />)}
      </SettingsCard>
    </div>
  )
}

function CommandToJoin() {
  const [system, setSystem] = useState(ownSystem)
  const pairing = usePairing()
  return (
    <Stack gap={4}>
      <Text as="p" tone="muted">{installAdvice()}</Text>
      <SegmentedControl label="System" variant="inset" fill options={SYSTEMS} value={system} onChange={setSystem} />
      <Command system={system} {...pairing} />
      <Expiry until={pairing.pairing?.until} />
      <ComputerList joining stalled={!!pairing.error && !pairing.pairing} />
    </Stack>
  )
}

function AfterClose({ onClose, children }: { onClose: (() => void) | undefined; children: ReactNode }) {
  const after = useRef(onClose)
  useEffect(() => () => after.current?.(), [])
  return children
}

export const openAddComputer = ({ onClose }: { onClose?: () => void } = {}): void => openDialog(close => <AfterClose onClose={onClose}><AddComputer close={close} /></AfterClose>)
