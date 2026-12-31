import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button, Dialog, Field, Input, Stack, Text } from '../../design-system/index.ts'
import { CODE_SHORT, codeDigits, resendLabel, waitText } from '../../lib/mailCode/index.ts'
import { codeFailed, sendFailed, sentSays } from './confirmText.ts'
import { hubCalls } from './hubCalls.ts'

type Shown = { to: string | null; code: string; busy: 'sending' | 'checking' | null; error: string | null; again: boolean; says: string | null; until: number }

const START: Shown = { to: null, code: '', busy: 'sending', error: null, again: false, says: null, until: 0 }

export function ConfirmItsYou({ why, close, done }: { why: string; close: () => void; done: () => void }) {
  const field = useRef<HTMLInputElement>(null)
  const here = useRef(true)
  const [shown, setShown] = useState<Shown>(START)
  const [now, setNow] = useState(() => Date.now())
  const { to, code, busy, error, again, says, until } = shown
  const wait = Math.max(0, Math.ceil((until - now) / 1000))
  const set = (change: Partial<Shown>) => { if (here.current) setShown(last => ({ ...last, ...change })) }
  const refocus = () => {
    field.current?.focus()
    field.current?.select()
  }

  const send = async (first = false) => {
    set({ busy: 'sending', error: null, says: null })
    try {
      const answer = await hubCalls.confirm()
      if (!here.current) return
      if (answer.confirmed) return done()
      setNow(Date.now())
      set({
        busy: null, to: answer.to, until: Date.now() + answer.wait * 1000, ...(answer.sent && { code: '' }),
        says: sentSays(answer, first),
      })
    } catch (failure) {
      set({ busy: null, error: sendFailed(failure), again: true })
    }
    if (here.current) refocus()
  }

  const check = async (typed: string) => {
    if (busy) return
    if (typed.length !== 6) {
      set({ error: CODE_SHORT, again: true })
      return refocus()
    }
    set({ busy: 'checking', error: null, says: null })
    try {
      await hubCalls.confirmCode(typed)
      if (here.current) done()
    } catch (failure) {
      const { says: why, again: same } = codeFailed(failure)
      set({ busy: null, error: why, again: same })
      if (here.current) refocus()
    }
  }

  const change = (value: string) => {
    const digits = codeDigits(value)
    set({ code: digits, error: null })
    if (digits.length === 6 && digits !== code) void check(digits)
  }

  const start = useRef(send)
  useEffect(() => {
    here.current = true
    void start.current(true)
    return () => { here.current = false }
  }, [])

  const counting = wait > 0
  useEffect(() => {
    if (!counting) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [counting])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    void check(code)
  }

  return (
    <Dialog title="Confirm it’s you" onClose={close} width={440} initialFocus={field} footer={<>
      <Button kind="ghost" onClick={() => { void send() }} disabledReason={busy ? 'One moment…' : wait ? `Wait ${waitText(wait)} for a new code.` : undefined}>{busy === 'sending' ? 'Sending…' : resendLabel(wait)}</Button>
      <Button kind="primary" type="submit" form="confirm-its-you" loading={busy === 'checking'} disabledReason={busy === 'sending' ? 'Sending the code…' : error && !again ? 'Enter another code first.' : undefined}>Confirm</Button>
    </>}>
      <form id="confirm-its-you" className="dialog-body" noValidate onSubmit={submit}>
        <Stack gap={4}>
          <Text as="p" tone="muted">{`${why} ${to ? `We sent a code to ${to}. It works for 10 minutes.` : 'We send a code to the email address of your account.'}`}</Text>
          <Field label="Code from the email" error={error}>
            <Input ref={field} inputMode="numeric" autoComplete="one-time-code" readOnly={busy === 'checking'} value={code} onChange={event => change(event.target.value)} />
          </Field>
          <Text as="p" size="xs" tone="muted" role="status">{says}</Text>
        </Stack>
      </form>
    </Dialog>
  )
}
