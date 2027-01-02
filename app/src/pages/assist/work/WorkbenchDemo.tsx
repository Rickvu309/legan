import { useState } from 'react'
import { Button, Dialog, Icon, IconButton, LeganLogo } from '../../../design-system/index.ts'
import { update, useStore } from '../../../lib/store.ts'

const STEPS = [
  { title: 'Choose where to work', icon: 'server', example: 'Chat on your computer', body: 'Choose Chat for a question or Code to work on a repository. Select a connected computer next to the tabs.' },
  { title: 'Add context', icon: 'docRow', example: 'Turn these notes into a client memo.', body: 'Choose a project, then use the plus button to attach files or link issues. Describe the result you want.' },
  { title: 'Follow the result', icon: 'asChat', example: 'Client memo ready for review', body: 'Press Enter to start. Reopen the chat from its project in the sidebar to review the result or ask for changes.' },
]

export function WorkbenchDemo() {
  const visible = useStore(s => s.workView?.tip !== false)
  const [index, setIndex] = useState<number | null>(null)
  const step = index === null ? null : STEPS[index]
  const close = () => setIndex(null)
  if (!visible) return null
  return (
    <div className="as-demo">
      <Button kind="ghost" className="as-demo-card" onClick={() => setIndex(0)}>
        <span className="as-demo-thumb" aria-hidden="true"><LeganLogo size={50} color="currentColor" /><span><Icon name="asDemoPlay" /></span></span>
        <span className="as-demo-copy">Take a tour of Work<span>Start a chat, attach files and follow the result</span></span>
        <Icon name="openOut" />
      </Button>
      <IconButton size="sm" label="Dismiss demo" icon="close" className="as-demo-close" onClick={() => update(s => ({ workView: { ...s.workView, tip: false } }))} />
      {step && index !== null && <Dialog title="Work in Legan" onClose={close} footer={<>
        {index > 0 && <Button onClick={() => setIndex(index - 1)}>Back</Button>}
        <Button kind="primary" onClick={() => index + 1 === STEPS.length ? close() : setIndex(index + 1)}>{index + 1 === STEPS.length ? 'Done' : 'Next'}</Button>
      </>}>
        <div className="dialog-body as-demo-step" aria-live="polite">
          <div><Icon name={step.icon} />{step.example}</div>
          <h2>{index + 1}. {step.title}</h2>
          {step.body}
        </div>
      </Dialog>}
    </div>
  )
}
