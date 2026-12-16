import { useEffect, useRef, useState } from 'react'
import './icons.js'
import './setup.css'
import { getState, useStore } from '../../lib/store.js'
import { navigate } from '../../lib/router.js'
import { Button, Icon, IconButton, Textarea, LeganLogo, Spinner, CodeBlock, Text, useHotkey } from '../../design-system'
import {
  STEPS, WORK_TYPES, AGENTS, AGENT_IDS, agentOf, agentIssue, examplesFor, startPairing, goStep, chooseWork, skipFirstTask, handOverFirstTask, saveDraft,
} from './model.js'
import { DemoControls, usePairingArrival, connectCommand } from './Computer.jsx'
import { useLocalComputer, useEngineKind } from './live.js'

// The start guide: three screens from a new account to a real task running. Its last step opens that task.

function Head({ title, sub }) {
  return (
    <div className="bs-start-head">
      <Text as="h1" id="bs-step-title" variant="title" tone="heading">{title}</Text>
      {sub && <Text as="p" tone="muted">{sub}</Text>}
    </div>
  )
}

const Skip = ({ onClick, children = 'Skip for now' }) => (
  <button type="button" className="bs-link bs-skip" onClick={onClick}>{children}</button>
)

function Work({ chosen }) {
  // Up and Down move between the choices, like a menu.
  const move = e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const all = [...e.currentTarget.querySelectorAll('button')]
    const next = all[(all.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]
    e.preventDefault()
    next?.focus()
  }
  return (
    <>
      <Head title="What kind of work do you do?" sub="Legan suggests first tasks and templates that fit it." />
      <div className="bs-choices" role="group" aria-labelledby="bs-step-title" onKeyDown={move}>
        {WORK_TYPES.map((w, i) => (
          <button key={w.id} type="button" className="bs-choice" autoFocus={chosen ? chosen === w.id : i === 0}
            aria-label={w.label + (chosen === w.id ? ', chosen' : '')} aria-describedby={'bs-work-' + w.id} onClick={() => chooseWork(w.id)}>
            <span className="ico-box"><Icon name={w.icon} /></span>
            <span className="main">
              <span className="a">{w.label}</span>
              <span className="b" id={'bs-work-' + w.id}>{w.description}</span>
            </span>
            <Icon name={chosen === w.id ? 'check' : 'chevronRight'} className="bs-choice-end" />
          </button>
        ))}
      </div>
      <Skip onClick={() => goStep('computer')} />
    </>
  )
}

// What the worker found: the agents that can run tasks, and one quiet line for each that can't.
function Found({ c }) {
  const ready = AGENT_IDS.filter(id => agentOf(c, id).state === 'ready')
  const problems = AGENT_IDS.filter(id => agentOf(c, id).state !== 'ready' && agentIssue(c, id))
  return (
    <>
      <div className="bs-found" role="status">
        <span className="ico-box"><Icon name="bsComputer" /></span>
        <span className="main">
          <span className="a">{c.name}</span>
          <span className="b">{ready.length ? ready.map(id => `${AGENTS[id].label} ${agentOf(c, id).version}`).join(' and ') + ' ready' : 'No agent can run tasks yet'}</span>
        </span>
        <Icon name={ready.length ? 'statusDone' : 'alertCircle'} size={16} />
      </div>
      {problems.map(id => (
        <p key={id} className="bs-quiet">
          {agentIssue(c, id).title}. <a className="bs-inline-link" href="#/beta/setup/computer">Fix it in Setup</a>
        </p>
      ))}
    </>
  )
}

function ComputerStep() {
  const c = useStore(s => s.betaSetup.computer)
  const kind = useEngineKind()
  usePairingArrival(c)
  // Without a worker on this computer the demo pairs one. Wait until the check is over, so a real computer never shows a made-up code.
  useEffect(() => { if (kind === 'preview' && c.status === 'not_connected') startPairing() }, [kind, c.status])
  // A computer that connects while the guide waits moves on by itself.
  const waited = useRef(false)
  if (c.status === 'pairing' || c.status === 'offline') waited.current = true
  useEffect(() => {
    if (c.status !== 'online' || !waited.current) return
    const t = setTimeout(() => goStep('first-task'), 900)
    return () => clearTimeout(t)
  }, [c.status])
  const next = () => goStep('first-task')

  if (c.status === 'online') return (
    <>
      <Head title="Your computer is ready" sub="Legan runs your tasks here with your own plan. Each task gets its own folder, and your files stay on this computer." />
      <Found c={c} />
      <Button kind="primary" size="lg" className="bs-wide" autoFocus onClick={next} kbd="↵">Continue</Button>
    </>
  )
  if (kind === 'checking' || c.status === 'not_connected') return (
    <>
      <Head title="Looking for your computer" sub="Legan runs your tasks with Claude Code or Codex on your own computer." />
      <div className="bs-found" role="status"><Spinner size="sm" label="Looking" /><span className="main"><span className="a">Checking this computer</span></span></div>
      <Skip onClick={next} />
    </>
  )
  const offline = c.status === 'offline'
  return (
    <>
      <Head title={offline ? `${c.name} is offline` : 'Connect your computer'}
        sub={offline ? 'Start the Legan worker on it again. The guide moves on when it’s back.' : 'Run this in Terminal on the computer that should do your tasks. The guide moves on when it connects.'} />
      <CodeBlock code={offline ? 'npx legan-worker start' : connectCommand(c.pairingCode)} filename="Terminal" />
      <div className="bs-found" role="status" aria-live="polite">
        <Spinner size="sm" label="Waiting" />
        <span className="main">
          <span className="a">Waiting for your computer</span>
          <span className="b">Needs Node.js 20 or newer and Claude Code or Codex signed in</span>
        </span>
      </div>
      <Skip onClick={next} />
      {c.status === 'pairing' && <DemoControls c={c} states={false} />}
    </>
  )
}

function FirstTask({ workType, draft }) {
  const c = useStore(s => s.betaSetup.computer)
  const [text, setText] = useState(draft ?? '')
  const [error, setError] = useState(false)
  const box = useRef(null)
  const typed = useRef(text)
  typed.current = text
  // Back and Finish later keep what was typed, in the same session only. Handing the task over clears it.
  const session = useRef(getState().session)
  useEffect(() => () => {
    const now = getState()
    if (now.session === session.current && now.betaSetup.onboarding.step !== 'done') saveDraft(typed.current)
  }, [])
  const online = c.status === 'online'
  const write = value => { setText(value); setError(false) }
  const submit = () => {
    if (!text.trim()) { setError(true); box.current?.focus(); return }
    navigate('/beta/task/' + handOverFirstTask(text))
  }
  const pick = example => {
    write(example)
    requestAnimationFrame(() => { const el = box.current; el?.focus(); el?.setSelectionRange(example.length, example.length) })
  }
  return (
    <>
      <Head title="What should Legan do first?"
        sub={online
          ? `Brief it like a colleague. Legan starts right away on ${c.name} with ${AGENTS[c.agent].label} and shows you each step.`
          : 'Brief it like a colleague. Legan starts as soon as your computer connects.'} />
      <form className="bs-first" noValidate onSubmit={e => { e.preventDefault(); submit() }}>
        <Textarea ref={box} bordered autoSize rows={3} value={text} autoFocus aria-labelledby="bs-step-title"
          aria-invalid={error || undefined} aria-describedby={error ? 'bs-first-error' : undefined}
          placeholder="Tóm tắt hợp đồng này thành 1 trang" className="bs-brief"
          onChange={e => write(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit() } }} />
        {error && <p className="bs-error" id="bs-first-error" role="alert">Describe the task, or pick an example.</p>}
        <div className="bs-examples" role="group" aria-label="Examples">
          {examplesFor(workType).map(x => (
            <button key={x} type="button" className="bs-example" onClick={() => pick(x)}>
              <Icon name="sparkle" /><span>{x}</span>
            </button>
          ))}
        </div>
        <Button kind="primary" size="lg" type="submit" className="bs-wide" kbd="↵">Hand to Legan</Button>
      </form>
      <Skip onClick={() => { skipFirstTask(); navigate('/beta/tasks') }}>Skip, I’ll add a task later</Skip>
    </>
  )
}

export function Onboarding() {
  useLocalComputer()
  const o = useStore(s => s.betaSetup.onboarding)
  // A finished guide starts again from the top, keeping the answers.
  const step = STEPS.includes(o.step) ? o.step : 'work'
  const at = STEPS.indexOf(step)
  const back = at > 0 ? () => goStep(STEPS[at - 1]) : null
  useHotkey('escape', () => back?.())
  return (
    <div className="bs-start">
      <header className="bs-start-top">
        <span className="bs-start-logo"><LeganLogo size={20} /><span className="sr-only">Legan</span></span>
        <ol className="bs-dots" aria-label={`Step ${at + 1} of ${STEPS.length}`}>
          {STEPS.map((s, i) => <li key={s} className={i === at ? 'current' : i < at ? 'done' : ''} />)}
        </ol>
        <a className="bs-link" href="#/beta/tasks">Finish later</a>
      </header>
      <main className="bs-start-col" key={step} aria-labelledby="bs-step-title">
        {back && <IconButton icon="arrowLeft" label="Back" keys="Esc" className="bs-back" onClick={back} />}
        {step === 'work' && <Work chosen={o.workType} />}
        {step === 'computer' && <ComputerStep />}
        {step === 'first-task' && <FirstTask workType={o.workType} draft={o.draft} />}
      </main>
    </div>
  )
}
