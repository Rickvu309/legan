import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Dialog, SegmentedControl, Spinner, Stack, Text, openDialog } from '../../design-system/index.ts'
import { useStore } from '../../lib/store.ts'
import { setComputer } from '../../lib/agent/computer.ts'
import { api } from '../../lib/remote/index.ts'
import { cameWithoutWords } from '../../lib/remote/api.ts'
import type { ApiError } from '../../lib/remote/index.ts'
import type { Computer } from '../../../../shared/index.ts'
import { ComputerList, CopyMark, useCopy } from './computerList.tsx'
import { ON_WINDOWS, isWindows } from './computerFacts.ts'

const SYSTEMS = [
  { id: 'unix', label: 'macOS / Linux', caption: 'Paste into Terminal and press Enter.' },
  { id: 'windows', label: 'Windows', caption: `Paste into PowerShell and press Enter. Open it normally, not as administrator. ${ON_WINDOWS}.` },
]
type PairingCode = { expiresAt: string; commands: Record<string, string> }

type Pairing = PairingCode & { until: number }

type PairingState = { pairing: Pairing | null; error: ApiError | null; retry: () => void }

const BY_ID = Object.fromEntries(SYSTEMS.map(s => [s.id, s]))
const ownSystem = (): string => {
  const browser: Navigator & { userAgentData?: { platform?: string } } = navigator
  return /^win/i.test(browser.userAgentData?.platform || browser.platform || '') ? 'windows' : 'unix'
}
const NONE: Computer[] = []
const HOW = 'Legan works through Claude Code or Codex on a computer that stays on. Install either one, sign in, then run this command. Pair only your own computer login.'
const CODE_LIFE = 600_000

function usePairing(): PairingState {
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let due = true
    const ask = () => {
      if (!due || document.visibilityState !== 'visible') return
      due = false
      void api().machines.pairingCode().then(got, (failure: ApiError) => { if (live) setError(failure) })
    }
    const got = (fields: unknown) => {
      if (!live) return
      const next: PairingCode = fields as PairingCode
      const left = Date.parse(next.expiresAt) - Date.now()
      const life = left > 0 && left <= CODE_LIFE ? left : CODE_LIFE
      setPairing({ ...next, until: Date.now() + life })
      setError(null)
      timer = setTimeout(() => { due = true; ask() }, life)
    }
    ask()
    document.addEventListener('visibilitychange', ask)
    return () => { live = false; clearTimeout(timer); document.removeEventListener('visibilitychange', ask) }
  }, [attempt])
  return { pairing, error, retry: () => { setError(null); setAttempt(n => n + 1) } }
}

function CommandRow({ command }: { command: string }) {
  const [copied, copy] = useCopy(command)
  return (
    <>
      <Button kind="ghost" className={'ac-cmd' + (copied ? ' copied' : '')} onClick={copy}>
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
      {command ? <CommandRow key={command} command={command} />
        : failed ? (
          <div className="ac-cmd-box" role="alert">
            <span className="ac-cmd-error">Couldn’t get a command. {error.message && !cameWithoutWords(error.code) ? error.message : 'Legan couldn’t make one right now.'}</span>
            <Button kind="ghost" size="sm" onClick={retry}>Try again</Button>
          </div>
        ) : <div className="ac-cmd-box is-wait"><Spinner size="sm" label="Getting a command" /></div>}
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
  return <span className="ac-foot-note">{left > 0 ? `Works once. Expires in ${clock(left)}` : 'Getting a fresh command…'}</span>
}

export function AddComputer({ close }: { close: () => void }) {
  const listed = useStore(s => s.computers) ?? NONE
  const [known] = useState(() => new Set(listed.map(c => c.id)))
  const [system, setSystem] = useState(ownSystem)
  const pairing = usePairing()
  const subId = useId()
  const joined = listed.find(c => !known.has(c.id))
  const joinedId = joined?.id
  const takesWork = !!joined && !isWindows(joined)
  const done = useRef<HTMLElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const showJoined = () => body.current?.querySelector('.pc-join')?.scrollIntoView({ block: 'nearest' })
  useEffect(() => {
    if (!joinedId) return
    if (takesWork) setComputer({ machine: joinedId })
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
          <Text as="p" id={subId} tone="muted" className="ac-sub">{HOW}</Text>
          <SegmentedControl label="System" variant="inset" fill options={SYSTEMS} value={system} onChange={setSystem} />
          <Command system={system} {...pairing} />
          <ComputerList computers={listed.filter(c => known.has(c.id))} joining joined={joined} stalled={!!pairing.error && !pairing.pairing} />
        </Stack>
      </div>
    </Dialog>
  )
}

export function ConnectComputer({ children }: { children: (connected: boolean, computer: ReactNode) => ReactNode }) {
  const listed = useStore(s => s.computers) ?? NONE
  const ready = listed.find(c => !isWindows(c))
  const windows = listed.find(isWindows)
  const readyId = ready?.id
  const [had] = useState(!!ready)
  useEffect(() => { if (readyId && !had) setComputer({ machine: readyId }) }, [readyId, had])
  return children(!!ready, ready ? <ComputerList joining joined={ready} /> : (
    <Stack gap={4}>
      {windows && <ComputerList joining joined={windows} />}
      <CommandToJoin key={windows?.id ?? 'first'} />
    </Stack>
  ))
}

function CommandToJoin() {
  const [system, setSystem] = useState(ownSystem)
  const pairing = usePairing()
  return (
    <Stack gap={4}>
      <Text as="p" tone="muted">{HOW}</Text>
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
