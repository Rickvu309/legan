import { useEffect, useState } from 'react'
import '../settings/settings.css'
import './icons.js'
import './setup.css'
import { useStore } from '../../lib/store.js'
import { navigate } from '../../lib/router.js'
import {
  Button, Icon, Input, Textarea, Field, Chip, LeganLogo, SegmentedControl, SettingsCard, toast,
} from '../../design-system'
import {
  STEPS, FIRM_TYPES, AGENTS, AGENT_IDS, STARTERS, agentOf, firmLabel, setProfile, startPairing, cancelPairing, setDefaultAgent,
  goStep, reopenStep, completeStep, restartOnboarding, handOverFirstTask, saveFirstProject,
} from './model.js'
import { PairingCard, DemoControls, usePairingArrival } from './Computer.jsx'
import { Channel } from './Accounts.jsx'
import { useLocalComputer } from './live.js'

const LABELS = { welcome: 'Welcome', profile: 'About you', computer: 'Your computer', channels: 'Channels', project: 'First project', task: 'First task' }
const SKIPPABLE = ['computer', 'channels', 'project', 'task']

function Progress({ step, o }) {
  const at = STEPS.indexOf(step)
  return (
    <div className="bs-progress-wrap">
      <ol className="bs-progress" aria-label="Setup steps">
        {STEPS.map((s, i) => (
          <li key={s} className={o.done.includes(s) ? 'done' : o.skipped.includes(s) ? 'skipped' : i === at ? 'current' : ''}
            aria-current={i === at ? 'step' : undefined}>
            <span className="sr-only">{LABELS[s]}{o.done.includes(s) ? ', done' : o.skipped.includes(s) ? ', skipped' : ''}</span>
          </li>
        ))}
      </ol>
      <span className="bs-progress-text">Step {at + 1} of {STEPS.length}</span>
    </div>
  )
}

function Head({ title, sub }) {
  return <div className="bs-start-head"><h1>{title}</h1>{sub && <p>{sub}</p>}</div>
}

function Foot({ step, onSkip, primary = 'Continue', disabled }) {
  const prev = STEPS[STEPS.indexOf(step) - 1]
  return (
    <div className="bs-start-foot">
      {prev && <Button kind="ghost" icon="arrowLeft" onClick={() => goStep(prev)}>Back</Button>}
      <span className="grow" />
      {SKIPPABLE.includes(step) && <Button kind="ghost" onClick={onSkip}>Skip for now</Button>}
      <Button kind="primary" type="submit" disabled={disabled}>{primary}</Button>
    </div>
  )
}

const clip = (text, n = 52) => text.length > n ? text.slice(0, n - 1).trimEnd() + '…' : text

function Suggest({ text, onPick }) {
  return (
    <div className="bs-suggest"><span>Try</span>
      <Chip as="button" icon="sparkle" title={text} aria-label={text} onClick={() => onPick(text)}>{clip(text)}</Chip>
    </div>
  )
}

const Form = ({ onSubmit, children }) => (
  <form className="bs-start-form" noValidate onSubmit={e => { e.preventDefault(); onSubmit() }}>{children}</form>
)

function Welcome({ name }) {
  return (
    <div className="bs-welcome">
      <LeganLogo size={48} />
      <Head title={name ? `Welcome to Legan, ${name}` : 'Welcome to Legan'}
        sub="Legan is your AI colleague for research, drafting and decks. Let’s get you to your first task in about 3 minutes." />
      <SettingsCard flush className="bs-plan">
        {[
          ['person', 'Tell us about your work', 'Your role and type of firm'],
          ['bsComputer', 'Connect your computer', 'Legan runs tasks with Claude Code or Codex'],
          ['issue', 'Hand over your first task', 'Start a project and brief Legan'],
        ].map(([icon, a, b]) => (
          <div key={a} className="bs-plan-row">
            <span className="ico-box"><Icon name={icon} /></span>
            <div><div className="a">{a}</div><div className="b">{b}</div></div>
          </div>
        ))}
      </SettingsCard>
      <Button kind="primary" size="lg" className="bs-wide" onClick={() => completeStep('welcome')}>Get started</Button>
    </div>
  )
}

function Profile({ o }) {
  const profile = useStore(s => s.betaSetup.profile)
  const [role, setRole] = useState(profile.role)
  const [firm, setFirm] = useState(profile.firmType)
  const [err, setErr] = useState({})
  return (
    <Form onSubmit={() => {
      const missing = { role: !role.trim(), firm: !firm }
      if (missing.role || missing.firm) return setErr(missing)
      setProfile({ role: role.trim(), firmType: firm })
      completeStep('profile')
    }}>
      <Progress step="profile" o={o} />
      <Head title="About you" sub="Legan adjusts templates, examples and tone to your work." />
      <Field label="Your role" error={err.role && 'Enter your role.'}>
        <Input size="lg" value={role} autoFocus placeholder="Senior associate" onChange={e => { setRole(e.target.value); setErr({ ...err, role: false }) }} />
      </Field>
      <div className="bs-group">
        <span className="bs-label" id="firm-label">Type of firm</span>
        <div className="bs-firms" role="radiogroup" aria-labelledby="firm-label">
          {FIRM_TYPES.map(f => (
            <button key={f.id} type="button" role="radio" aria-checked={firm === f.id} className="s-plan bs-firm"
              onClick={() => { setFirm(f.id); setErr({ ...err, firm: false }) }}>
              <span className="s-radio" />
              <span><span className="a">{f.label}</span><span className="b">{f.description}</span></span>
            </button>
          ))}
        </div>
        {err.firm && <p className="bs-error" role="alert">Choose the type of firm.</p>}
      </div>
      <Foot step="profile" />
    </Form>
  )
}

const found = c => {
  const ready = AGENT_IDS.filter(id => agentOf(c, id).state === 'ready').map(id => `${AGENTS[id].label} ${agentOf(c, id).version}`)
  return ready.length ? `${ready.join(' and ')} found` : 'No agent found yet'
}

function ComputerStep({ o }) {
  const c = useStore(s => s.betaSetup.computer)
  usePairingArrival(c)
  useEffect(() => { if (c.status === 'not_connected') startPairing() }, [])
  const online = c.status === 'online'
  const skip = () => { if (c.status === 'pairing') cancelPairing(); completeStep('computer', { skipped: true }) }
  return (
    <Form onSubmit={() => online ? completeStep('computer') : toast('Run the command first, or skip for now')}>
      <Progress step="computer" o={o} />
      <Head title="Connect your computer" sub="Legan runs your tasks with Claude Code or Codex on your own computer. Your files stay there." />
      {online ? (
        <SettingsCard flush>
          <div className="bs-success">
            <Icon name="statusDone" size={16} />
            <div className="main">
              <div className="a">{c.name} is connected</div>
              <div className="b">{found(c)}, working folder {c.folder}</div>
            </div>
          </div>
        </SettingsCard>
      ) : (
        <>
          <div className="bs-agent-pick">
            <span className="bs-label">I mostly use</span>
            <SegmentedControl label="Default agent" value={c.agent} onChange={setDefaultAgent}
              options={Object.entries(AGENTS).map(([id, a]) => ({ id, label: a.label }))} />
          </div>
          {c.status === 'pairing'
            ? <SettingsCard flush><PairingCard c={c} onCancel={null} /></SettingsCard>
            : <SettingsCard flush><div className="bs-success"><Icon name="alertCircle" size={16} /><div className="main"><div className="a">{c.name || 'Your computer'} needs attention</div><div className="b">Open Computer in Setup to fix it.</div></div><Button href="#/beta/setup/computer">Open</Button></div></SettingsCard>}
          {c.status === 'pairing' && <p className="bs-hint">Needs Node.js 20 or newer and {AGENTS[c.agent].label} signed in.</p>}
        </>
      )}
      <Foot step="computer" onSkip={skip} disabled={!online} />
      {c.status === 'pairing' && <DemoControls c={c} states={false} />}
    </Form>
  )
}

function Channels({ o }) {
  const a = useStore(s => s.betaSetup.accounts)
  return (
    <Form onSubmit={() => completeStep('channels')}>
      <Progress step="channels" o={o} />
      <Head title="Reach Legan from anywhere" sub="Optional. Hand over tasks and get results by email or Telegram. Everything also shows up in the app." />
      <SettingsCard flush>
        <Channel icon="mail" name="Email" connected={a.email.status === 'connected'}
          detail={`Send tasks from ${a.email.address}`} setup="Send or forward tasks from your work address." />
        <Channel icon="bsPlane" name="Telegram" connected={a.telegram.status === 'connected'}
          detail={`Chatting as ${a.telegram.handle}`} setup="Chat with the Legan bot to hand over tasks." />
      </SettingsCard>
      <p className="bs-hint">Setting up a channel opens Channels. Your progress here is saved.</p>
      <Foot step="channels" onSkip={() => completeStep('channels', { skipped: true })} />
    </Form>
  )
}

// The guide keeps the ids of the project and task it made. These read their current names.
const useProjectName = id => useStore(s => s.betaProjects.find(p => p.id === id)?.name)
const useTaskTitle = id => useStore(s => s.tasks.find(t => t.id === id)?.title)

function Project({ o, firm }) {
  const saved = useStore(s => s.betaProjects.find(p => p.id === o.project))
  const [name, setName] = useState(saved?.name ?? '')
  const [about, setAbout] = useState(saved?.description ?? '')
  const [err, setErr] = useState(false)
  const example = STARTERS[firm || 'consulting'].project
  return (
    <Form onSubmit={() => {
      if (!name.trim()) return setErr(true)
      saveFirstProject(name.trim(), about.trim())
      toast(saved ? 'Project saved' : 'Project created')
    }}>
      <Progress step="project" o={o} />
      <Head title="Create your first project" sub="A project keeps related tasks, documents and context together." />
      <Field label="Project name" error={err && 'Name your project.'}>
        <Input size="lg" value={name} autoFocus placeholder="Thẩm định pháp lý Dự án Sunrise" onChange={e => { setName(e.target.value); setErr(false) }} />
      </Field>
      {!name && <Suggest text={example} onPick={setName} />}
      <Field label="What is it about?" description="Optional. Legan reads this as context for every task in the project.">
        <Textarea bordered rows={3} value={about} placeholder="Khách hàng, mục tiêu và thời hạn" onChange={e => setAbout(e.target.value)} />
      </Field>
      <Foot step="project" primary="Create project" onSkip={() => completeStep('project', { skipped: true, project: '' })} />
    </Form>
  )
}

function Task({ o, firm }) {
  const c = useStore(s => s.betaSetup.computer)
  const project = useProjectName(o.project)
  const [text, setText] = useState('')
  const [err, setErr] = useState(false)
  const example = STARTERS[firm || 'consulting'].task
  const online = c.status === 'online'
  return (
    <Form onSubmit={() => {
      if (!text.trim()) return setErr(true)
      handOverFirstTask(text.trim(), o.project)
    }}>
      <Progress step="task" o={o} />
      <Head title="Hand over your first task" sub="Describe it the way you would brief a colleague. Attach files later in the task." />
      <Field label="What should Legan do?" error={err && 'Describe the task.'}>
        <Textarea bordered rows={4} value={text} autoFocus placeholder="Rà soát, nghiên cứu, soạn thảo hoặc làm slide" onChange={e => { setText(e.target.value); setErr(false) }} />
      </Field>
      {!text && <Suggest text={example} onPick={setText} />}
      <SettingsCard flush className="bs-context">
        <div className="bs-context-row"><Icon name="project" /><span className="k">Project</span><span className="v">{project || 'No project'}</span></div>
        <div className="bs-context-row">
          <Icon name="bsComputer" /><span className="k">Runs on</span>
          <span className="v">{online ? `${c.name}, ${AGENTS[c.agent].label}` : 'Waits until you connect a computer'}</span>
        </div>
      </SettingsCard>
      <Foot step="task" primary="Hand over to Legan" onSkip={() => completeStep('task', { skipped: true, task: '' })} />
    </Form>
  )
}

function Done({ o }) {
  const c = useStore(s => s.betaSetup.computer)
  const project = useProjectName(o.project)
  const task = useTaskTitle(o.task)
  const running = task && c.status === 'online'
  return (
    <div className="bs-welcome">
      <span className="bs-done-mark"><Icon name="statusDone" size={28} /></span>
      <Head title="You’re all set"
        sub={task ? (running ? 'Legan is working on your first task. You’ll see progress in Tasks.' : 'Your first task is waiting for your computer to connect.') : 'Setup is done. Hand over a task whenever you’re ready.'} />
      <SettingsCard flush className="bs-summary">
        {STEPS.filter(s => s !== 'welcome').map(s => {
          const skipped = o.skipped.includes(s)
          return (
            <div key={s} className="bs-summary-row">
              <Icon name={skipped ? 'statusBacklog' : 'statusDone'} />
              <span className="a">{LABELS[s]}</span>
              <span className="b">{skipped ? 'Skipped' : s === 'project' ? project : s === 'task' ? task : 'Done'}</span>
              {skipped && <button type="button" className="bs-link" onClick={() => reopenStep(s)} aria-label={`Set up ${LABELS[s]}`}>Set up</button>}
            </div>
          )
        })}
      </SettingsCard>
      <div className="bs-done-acts">
        <Button kind="primary" size="lg" className="bs-wide" onClick={() => navigate(task ? '/beta/task/' + o.task : '/beta/tasks')}>{task ? 'Open task' : 'Go to tasks'}</Button>
        <Button size="lg" className="bs-wide" onClick={() => navigate('/beta/setup')}>Review setup</Button>
      </div>
      <button type="button" className="bs-link" onClick={restartOnboarding}>Start the guide again</button>
    </div>
  )
}

export function Onboarding() {
  useLocalComputer()
  const o = useStore(s => s.betaSetup.onboarding)
  const firm = useStore(s => s.betaSetup.profile.firmType)
  const first = useStore(s => s.people.find(p => p.id === s.session.me)?.first)
  const view = o.finished ? 'done' : o.step
  return (
    <div className="bs-start">
      <header className="bs-start-top">
        <span className="brand"><LeganLogo size={18} />Set up Legan<span className="bs-firm-tag">{firmLabel(firm)}</span></span>
        <a className="bs-link" href="#/beta/setup">{view === 'done' ? 'Close' : 'Finish later'}</a>
      </header>
      <main className="bs-start-col" key={view} aria-label="Start guide">
        {view === 'welcome' && <Welcome name={first} />}
        {view === 'profile' && <Profile o={o} />}
        {view === 'computer' && <ComputerStep o={o} />}
        {view === 'channels' && <Channels o={o} />}
        {view === 'project' && <Project o={o} firm={firm} />}
        {view === 'task' && <Task o={o} firm={firm} />}
        {view === 'done' && <Done o={o} />}
      </main>
    </div>
  )
}
