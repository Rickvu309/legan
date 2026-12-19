import { useEffect, useId, useRef, useState } from 'react'
import { Button, Dialog, SegmentedControl, Spinner, Stack, Text, openDialog } from '../../design-system'
import { useStore } from '../../lib/store.js'
import { setComputer } from '../../lib/agent/computer.js'
import { api } from '../../lib/remote/index.js'
import { ComputerList, CopyMark, useCopy } from './computerList.jsx'

const SYSTEMS = [
  { id: 'unix', label: 'macOS / Linux', caption: 'Paste into Terminal and press Enter.' },
  { id: 'windows', label: 'Windows', caption: 'Paste into PowerShell and press Enter. Open it normally, not as administrator.' },
]
const BY_ID = Object.fromEntries(SYSTEMS.map(s => [s.id, s]))
const ownSystem = () => /^win/i.test(navigator.userAgentData?.platform || navigator.platform || '') ? 'windows' : 'unix'
const NONE = []
const CODE_LIFE = 600_000

function usePairing() {
  const [pairing, setPairing] = useState(null)
  const [error, setError] = useState(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    let timer
    const ask = () => api().machines.pairingCode().then(next => {
      if (!live) return
      const left = Date.parse(next.expiresAt) - Date.now()
      const life = left > 0 && left <= CODE_LIFE ? left : CODE_LIFE
      setPairing({ ...next, until: Date.now() + life })
      setError(null)
      timer = setTimeout(ask, life)
    }, failure => { if (live) setError(failure) })
    ask()
    return () => { live = false; clearTimeout(timer) }
  }, [attempt])
  return { pairing, error, retry: () => { setError(null); setAttempt(n => n + 1) } }
}

function CommandRow({ command }) {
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

function Command({ system, pairing, error, retry }) {
  const command = pairing?.commands[system]
  const failed = error && !command
  return (
    <Stack gap={2}>
      {command ? <CommandRow key={command} command={command} />
        : failed ? (
          <div className="ac-cmd-box" role="alert">
            <span className="ac-cmd-error">Couldn’t get a command. {error.message && error.message !== error.code ? error.message : 'Legan couldn’t make one right now.'}</span>
            <Button kind="ghost" size="sm" onClick={retry}>Try again</Button>
          </div>
        ) : <div className="ac-cmd-box is-wait"><Spinner size="sm" label="Getting a command" /></div>}
      <Text as="p" variant="caption" tone="muted" className={failed ? 'ac-hold' : undefined} aria-hidden={failed || undefined}>{BY_ID[system].caption}</Text>
    </Stack>
  )
}

const clock = ms => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function Expiry({ until }) {
  const [, setTick] = useState(0)
  useEffect(() => {
    const tick = setInterval(() => setTick(n => n + 1), 1000)
    return () => clearInterval(tick)
  }, [])
  if (!until) return <span className="ac-foot-note" />
  const left = until - Date.now()
  return <span className="ac-foot-note">{left > 0 ? `Works once. Expires in ${clock(left)}` : 'Getting a fresh command…'}</span>
}

export function AddComputer({ close }) {
  const listed = useStore(s => s.computers) ?? NONE
  const [known] = useState(() => new Set(listed.map(c => c.id)))
  const [system, setSystem] = useState(ownSystem)
  const pairing = usePairing()
  const subId = useId()
  const joined = listed.find(c => !known.has(c.id))
  const joinedId = joined?.id
  const done = useRef(null)
  useEffect(() => {
    if (!joinedId) return
    setComputer({ machine: joinedId })
    done.current?.focus()
  }, [joinedId])
  return (
    <Dialog onClose={close} width={560} title="Add computer" describedBy={subId}
      footer={<>
        {!joined && <Expiry until={pairing.pairing?.until} />}
        <Button ref={done} kind={joined ? 'primary' : 'secondary'} onClick={close}>Done</Button>
      </>}>
      <div className="dialog-body">
        <Stack gap={4}>
          <Text as="p" id={subId} tone="muted" className="ac-sub">Legan works through Claude Code or Codex on your computer. Install one and sign in, then run this command.</Text>
          <SegmentedControl label="System" variant="inset" fill options={SYSTEMS} value={system} onChange={setSystem} />
          <Command system={system} {...pairing} />
          <ComputerList computers={listed.filter(c => known.has(c.id))} joining joined={joined} stalled={!!pairing.error && !pairing.pairing} />
        </Stack>
      </div>
    </Dialog>
  )
}

function AfterClose({ onClose, children }) {
  const after = useRef(onClose)
  useEffect(() => () => after.current?.(), [])
  return children
}

export const openAddComputer = ({ onClose } = {}) => openDialog(close => <AfterClose onClose={onClose}><AddComputer close={close} /></AfterClose>)
