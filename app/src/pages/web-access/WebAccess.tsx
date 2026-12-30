import { useState, type ReactNode } from 'react'
import type { WebAnswer } from '../../../../shared/index.ts'
import { Button, Icon, confirmDialog, toast } from '../../design-system/index.ts'
import { webStands, type Carried } from './webRule.ts'
import './webAccess.css'

export function WebRow({ children }: { children: ReactNode }) {
  return <div className="web-access" role="group" aria-label="Web access"><Icon name="link" />{children}</div>
}

type Answered = { web: WebAnswer | null | undefined; carried: readonly (Carried | null | undefined)[] }

const stands = ({ web, carried }: Answered): boolean => webStands(web, carried.filter(one => !!one))

export function WebAccess({ web, carried, orElse, says, title, until, reads, onAnswer }: Answered & { orElse?: Answered | null; says: string; title: string; until: string; reads: string[]; onAnswer: (allowed: boolean) => Promise<unknown> }) {
  const [busy, setBusy] = useState(false)
  const allowed = stands({ web, carried })
  if (orElse && stands(orElse)) return null
  const set = async (next: boolean) => {
    setBusy(true)
    try {
      await onAnswer(next)
      toast(next ? 'Web allowed from the next run' : 'Web off from the next run')
    } catch (error) {
      toast(`Couldn’t change this. ${error instanceof Error ? error.message : 'Try again.'}`, { tone: 'error' })
    }
    setBusy(false)
  }
  const body = (
    <div className="web-question">
      <p>{until} In the same run it reads:</p>
      <ul>{reads.map(item => <li key={item}>{item}</li>)}</ul>
      <p>Text from someone else can hide instructions, such as sending what Legan reads to a web address. Allow this only if you trust where it came from.</p>
    </div>
  )
  const change = async () => {
    if (allowed) return set(false)
    if (await confirmDialog({ title, confirm: 'Allow the web', width: 480, body })) await set(true)
  }
  return (
    <WebRow>
      <span>{allowed ? 'You allowed Legan to use the web here' : says}</span>
      <Button kind="ghost" size="sm" disabled={busy} onClick={() => void change()}>
        {allowed ? 'Turn off' : 'Allow the web'}
      </Button>
    </WebRow>
  )
}
