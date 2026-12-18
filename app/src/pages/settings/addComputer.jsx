import { useEffect, useRef, useState } from 'react'
import { Badge, Button, Callout, CodeBlock, Dialog, Inline, InlineCode, SegmentedControl, Spinner, Stack, Text, openDialog } from '../../design-system'
import { useStore } from '../../lib/store.js'
import { AGENTS, AGENT_IDS, setComputer } from '../../lib/agent/computer.js'
import { api } from '../../lib/remote/index.js'

const SYSTEMS = [
  { id: 'unix', label: 'macOS or Linux', shell: 'Terminal', note: '' },
  { id: 'windows', label: 'Windows', shell: 'PowerShell', note: 'Open PowerShell normally, not as administrator. ' },
]
const BY_ID = Object.fromEntries(SYSTEMS.map(s => [s.id, s]))
const ownSystem = () => /^win/i.test(navigator.userAgentData?.platform || navigator.platform || '') ? 'windows' : 'unix'
const NONE = []
const SHORTEST_WAIT = 60_000

function usePairing() {
  const [pairing, setPairing] = useState(null)
  const [error, setError] = useState(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    let timer
    const ask = () => api().machines.pairingCode().then(next => {
      if (!live) return
      setPairing(next)
      setError(null)
      timer = setTimeout(ask, Math.max(SHORTEST_WAIT, Date.parse(next.expiresAt) - Date.now()))
    }, failure => { if (live) setError(failure) })
    ask()
    return () => { live = false; clearTimeout(timer) }
  }, [attempt])
  return { pairing, error, retry: () => { setError(null); setAttempt(n => n + 1) } }
}

function Command({ system, pairing, error, retry }) {
  const command = pairing?.commands[system]
  if (command) return <CodeBlock code={command} filename={BY_ID[system].shell} showCopy />
  if (error) return (
    <Callout tone="error" title="Couldn’t get a command">
      <Stack gap={2} align="start">{error.message && error.message !== error.code ? error.message : 'Legan couldn’t make a command right now.'}<Button size="sm" onClick={retry}>Try again</Button></Stack>
    </Callout>
  )
  return <Stack align="center" padding={4}><Spinner size="sm" label="Getting a command" /></Stack>
}

function Pair() {
  const [system, setSystem] = useState(ownSystem)
  const pairing = usePairing()
  const { shell, note } = BY_ID[system]
  return (
    <Stack gap={4}>
      <Text as="p" variant="reading">
        Connect a computer so Legan can do work on it with your Claude Code or Codex. Copy this command, paste it into {shell} on that computer, and press Enter.
      </Text>
      <SegmentedControl label="System" options={SYSTEMS} value={system} onChange={setSystem} />
      <Command system={system} {...pairing} />
      <Text as="p" variant="caption" tone="muted">{note}This command works once and expires in 10 minutes.</Text>
    </Stack>
  )
}

function readiness(computer, id) {
  const { label, signIn } = AGENTS[id]
  const agent = computer.agents?.find(a => a.id === id)
  if (!agent) return { ok: false, text: `${label} is not installed` }
  if (agent.problem === 'signed_out') return { ok: false, text: <>{label} is not signed in. On that computer, run: <InlineCode>{signIn}</InlineCode></> }
  if (agent.problem === 'sandbox') return { ok: false, text: `${label} can’t start its safety sandbox on that computer` }
  return { ok: true, text: `${label} is ready` }
}

function Connected({ computer }) {
  const reported = !!computer.lastSeenAt
  return (
    <Stack gap={3} role="status">
      <Text as="p" variant="reading" tone="heading">“{computer.name}” is connected.</Text>
      {reported ? AGENT_IDS.map(id => {
        const line = readiness(computer, id)
        return <Inline key={id} gap={2}><Badge dot tone={line.ok ? 'review' : 'pending'} /><Text>{line.text}</Text></Inline>
      }) : (
        <Inline gap={2}><Spinner size="sm" label="Checking" /><Text tone="muted">Checking {AGENT_IDS.map(id => AGENTS[id].label).join(' and ')} on that computer…</Text></Inline>
      )}
      {computer.updateAvailable && (
        <Text as="p" tone="muted">
          {computer.runnerVersion
            ? `Update available. This computer has runner ${computer.runnerVersion}. It updates by itself when it isn’t working, or run the command again to update now.`
            : 'Update available. Run the command again on this computer.'}
        </Text>
      )}
    </Stack>
  )
}

export function AddComputer({ close }) {
  const listed = useStore(s => s.computers) ?? NONE
  const [known] = useState(() => new Set(listed.map(c => c.id)))
  const joined = listed.find(c => !known.has(c.id))
  const joinedId = joined?.id
  const done = useRef(null)
  useEffect(() => {
    if (!joinedId) return
    setComputer({ machine: joinedId })
    done.current?.focus()
  }, [joinedId])
  return (
    <Dialog onClose={close} width={600} title="Add computer"
      footer={joined && <Button ref={done} kind="primary" onClick={close}>Done</Button>}>
      <div className="dialog-body">{joined ? <Connected computer={joined} /> : <Pair />}</div>
    </Dialog>
  )
}

export const openAddComputer = () => openDialog(close => <AddComputer close={close} />)
