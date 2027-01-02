import { useEffect, useRef, useState } from 'react'
import type { PullFeedback, PullRequest, WorkAttempt } from '../../../../../shared/index.ts'
import { useStore } from '../../../lib/store.ts'
import { factoryApi } from '../api.ts'
import { usePress } from './press.ts'

type Reading = { run: string; feedback: PullFeedback; ids: string[] }

const keysOf = ({ comments, checks }: PullFeedback): string[] => [...comments.map((_, i) => `c${i}`), ...checks.map((_, i) => `k${i}`)]

export function useGithub(attempt: WorkAttempt, pull: PullRequest | null | undefined) {
  const computer = useStore(s => s.computers?.find(one => one.id === attempt.target.machine))
  const old = computer && !computer.readsGithub
  const [reading, set] = useState<Reading | null>(null)
  const cancel = useRef<(() => void) | null>(null)
  const [busy, setBusy] = useState(false)
  const [status, say] = useState('')
  const [problem, fail] = useState('')
  const press = usePress('Legan couldn’t start the read. Check your connection and try again.')
  const id = attempt.id
  const number = pull?.number
  useEffect(() => {
    set(null)
    setBusy(false)
    say('')
    fail('')
    return () => { cancel.current?.() }
  }, [id, number])
  const read = (all = false) => {
    if (cancel.current || !number) return
    fail('')
    set(null)
    setBusy(true)
    const api = factoryApi()
    let run = ''
    let finished = false
    let timer: ReturnType<typeof setTimeout>
    const stop = () => { if (run) void api.stopGithub(run).catch(() => {}) }
    const finish = () => {
      finished = true
      clearTimeout(timer)
      clearTimeout(deadline)
      cancel.current = null
      setBusy(false)
      say('')
    }
    cancel.current = () => {
      finish()
      stop()
    }
    const deadline = setTimeout(() => {
      cancel.current?.()
      fail('Reading GitHub took too long. Check the computer and try again.')
    }, 4 * 60_000)
    const poll = async () => {
      try {
        const result = await api.githubRead(id, run)
        if (finished) return
        if (result.waiting) {
          say(result.waiting)
          timer = setTimeout(poll, 1500)
          return
        }
        if (result.feedback) set({ run, feedback: result.feedback, ids: all ? keysOf(result.feedback) : [] })
        else fail(result.problem || 'Legan couldn’t read GitHub. Try again.')
      } catch {
        if (finished) return
        stop()
        fail('Legan couldn’t get the result. Check your connection and try again.')
      }
      finish()
    }
    void press.press(id, requestId => api.readGithub(id, { requestId }), result => {
      run = result
      if (finished) stop()
      else void poll()
    }, finish)
  }
  const toggle = (key: string) => set(prev => prev && { ...prev, ids: prev.ids.includes(key) ? prev.ids.filter(one => one !== key) : [...prev.ids, key] })
  const current = reading?.feedback.number === pull?.number ? reading : null
  const pick = current?.ids.length ? { run: current.run, ids: current.ids } : null
  return { pick, toggle, read, status, reading: current, head: pull?.head, busy: busy || press.busy, problem: problem || press.problem, name: computer?.name ?? attempt.target.machineName, old }
}
