import { useState, type KeyboardEvent } from 'react'
import type { Invoice, Plan } from '../../../../shared/index.ts'
import { useStore } from '../../lib/store.ts'
import { navigate } from '../../lib/router.ts'
import { Input, SettingsSection, SettingsCard, SettingsRow, Button, Icon, Dialog, openDialog, toast } from '../../design-system/index.ts'
import { Page, Go, Val, Bar, MetaGap, setIn, download, logAudit, me } from './kit.tsx'

type PlanInfo = { price: number; seats: number; drafts: number; blurb: string }

export const PLANS: Record<Plan, PlanInfo> = {
  Free: { price: 0, seats: 3, drafts: 50, blurb: 'Up to 3 members and 50 agent drafts a month' },
  Team: { price: 12, seats: 5, drafts: 300, blurb: '$12 per member per month, 5 seats, 300 agent drafts' },
  Business: { price: 24, seats: 25, drafts: 1000, blurb: '$24 per member per month, 25 seats, 1,000 agent drafts' },
}
const PLAN_NAMES = Object.keys(PLANS) as Plan[]
const STEPS: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }
const money = (n: number) => '$' + n.toFixed(2)
export const NO_CARD = 'No card on file'
const NOW = { year: 27, month: 1 }

function switchPlan(pick: Plan) {
  setIn('billing', { plan: pick, renews: pick === 'Free' ? '' : 'Feb 1, 2027' })
  logAudit(me().id, `Changed the plan to ${pick}`)
  toast(`Switched to the ${pick} plan`)
}

function usePlan() {
  const b = useStore(s => s.settings.billing)
  const people = useStore(s => s.people).length
  const used = useStore(s => s.settings.agent.draftsUsed)
  const plan = PLANS[b.plan] || PLANS.Team
  return { b, plan, people, used, next: plan.price * people }
}

function ChangePlan({ close }: { close: () => void }) {
  const b = useStore(s => s.settings.billing)
  const people = useStore(s => s.people).length
  const [pick, setPick] = useState(b.plan)
  const tooSmall = PLANS[pick].seats < people
  const needsCard = PLANS[pick].price > 0 && b.paymentMethod === NO_CARD
  const apply = () => {
    if (pick === b.plan || tooSmall) return
    close()
    if (needsCard) openDialog(c => <PaymentDialog close={c} then={() => switchPlan(pick)} />)
    else switchPlan(pick)
  }
  const names = PLAN_NAMES
  const open = names.filter(n => PLANS[n].seats >= people)
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = STEPS[e.key]
    if (!step || !open.length) return
    e.preventDefault()
    const next = open[(open.indexOf(pick) + step + open.length) % open.length]!
    setPick(next)
    e.currentTarget.querySelector<HTMLElement>(`[data-plan="${next}"]`)?.focus()
  }
  return (
    <Dialog onClose={close} width={520} title="Change plan" className="s-dlg"
      footer={<>
        <Button kind="ghost" className="s-plan-details" onClick={() => { close(); navigate('/settings/billing/plan') }}>Plan details</Button>
        <Button kind="ghost" onClick={close}>Cancel</Button>
        <Button kind="primary" disabled={pick === b.plan || tooSmall} onClick={apply}>{needsCard && pick !== b.plan ? 'Add card' : 'Change plan'}</Button>
      </>}>
      <div className="dialog-body" role="radiogroup" aria-label="Plan" onKeyDown={onKey} style={{ paddingTop: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ marginBottom: 6 }}>Billing changes apply from the next invoice.</div>
        {PLAN_NAMES.map(name => {
          const p = PLANS[name]
          const blocked = p.seats < people
          return (
            <button key={name} type="button" role="radio" data-plan={name} aria-checked={pick === name} aria-disabled={blocked || undefined} tabIndex={pick === name ? 0 : -1} className="s-plan" onClick={() => !blocked && setPick(name)}>
              <span className="s-radio" />
              <div><div className="a">{name}{b.plan === name ? ' (current)' : ''}</div><div className="b">{blocked ? `Remove ${people - p.seats} member${people - p.seats === 1 ? '' : 's'} to switch. ${p.blurb}.` : p.blurb}</div></div>
              <span className="p">{p.price ? `$${p.price}` : 'Free'}</span>
            </button>
          )
        })}
      </div>
    </Dialog>
  )
}

function PaymentDialog({ close, then }: { close: () => void; then?: () => void }) {
  const [num, setNum] = useState('')
  const [exp, setExp] = useState('')
  const [err, setErr] = useState('')
  const save = () => {
    const digits = num.replace(/\s+/g, '')
    if (!/^\d{13,19}$/.test(digits)) return setErr('Enter a valid card number')
    const [, mm, yy] = /^(0[1-9]|1[0-2])\/(\d{2})$/.exec(exp.trim()) || []
    if (!mm) return setErr('Enter the expiry as MM/YY')
    if (+yy! < NOW.year || (+yy! === NOW.year && +mm < NOW.month)) return setErr('This card has expired')
    const brand = digits[0] === '4' ? 'Visa' : digits[0] === '5' ? 'Mastercard' : 'Card'
    setIn('billing', { paymentMethod: `${brand} ending ${digits.slice(-4)}` })
    toast('Payment method updated')
    close()
    then?.()
  }
  return (
    <Dialog onClose={close} width={460} title="Update payment method" className="s-dlg"
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={save}>Save card</Button></>}>
      <div className="dialog-body" style={{ paddingTop: 0 }}>
        <div className="fl">Card number</div>
        <Input autoFocus inputMode="numeric" autoComplete="cc-number" placeholder="1234 5678 9012 3456" value={num} aria-label="Card number" onChange={e => { setNum(e.target.value); setErr('') }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save() } }} />
        <div className="fl">Expiry</div>
        <Input style={{ width: 120 }} autoComplete="cc-exp" placeholder="MM/YY" value={exp} aria-label="Expiry" maxLength={5} onChange={e => { setExp(e.target.value); setErr('') }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save() } }} />
        {err && <div className="s-err" style={{ padding: '8px 0 0' }}>{err}</div>}
      </div>
    </Dialog>
  )
}

function EmailDialog({ close }: { close: () => void }) {
  const cur = useStore(s => s.settings.billing.billingEmail)
  const [v, setV] = useState(cur)
  const [err, setErr] = useState('')
  const save = () => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())) return setErr('Enter a valid email address')
    setIn('billing', { billingEmail: v.trim() })
    toast('Billing email updated')
    close()
  }
  return (
    <Dialog onClose={close} width={460} title="Billing email" className="s-dlg"
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={save}>Save</Button></>}>
      <div className="dialog-body" style={{ paddingTop: 0 }}>
        <div className="fl">Send invoices and receipts to</div>
        <Input autoFocus invalid={!!err} value={v} aria-label="Billing email" onChange={e => { setV(e.target.value); setErr('') }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save() } }} />
        {err && <div className="s-err" style={{ padding: '8px 0 0' }}>{err}</div>}
      </div>
    </Dialog>
  )
}

function InvoiceDialog({ close, inv, plan }: { close: () => void; inv: Invoice; plan: Plan }) {
  return (
    <Dialog onClose={close} width={460} title={`Invoice ${inv.date}`} className="s-dlg"
      footer={<>
        <Button kind="ghost" onClick={close}>Close</Button>
        <Button kind="primary" onClick={() => { download(`${inv.id}.txt`, `Legan invoice\nDate: ${inv.date}\nPlan: ${plan}\nAmount: ${money(inv.amount)}\nStatus: ${inv.status}\n`, 'text/plain'); toast('Receipt downloaded') }}>Download receipt</Button>
      </>}>
      <div className="dialog-body" style={{ paddingTop: 0 }}>
        <SettingsCard flush style={{ marginTop: 4 }}>
          <SettingsRow label="Plan" compact><Val>{plan}</Val></SettingsRow>
          <SettingsRow label="Amount" compact><Val>{money(inv.amount)}</Val></SettingsRow>
          <SettingsRow label="Status" compact><Val>{inv.status}</Val></SettingsRow>
        </SettingsCard>
      </div>
    </Dialog>
  )
}

export function Billing() {
  const ws = useStore(s => s.workspace)
  const invoices = useStore(s => s.invoices)
  const { b, plan, people, used, next } = usePlan()
  return (
    <Page title="Billing" sub={`${b.plan} plan for ${ws.name}, billed monthly.`}>
      <SettingsSection className="s-section" title="Plan">
        <SettingsCard flush>
          <SettingsRow label={b.plan} description={plan.price ? `$${plan.price} per member per month` : 'Free for up to 3 members'}>
            <Button style={{ width: 108 }} onClick={() => openDialog(close => <ChangePlan close={close} />)}>Change plan</Button>
          </SettingsRow>
          <SettingsRow label="Seats" description={`${people} of ${plan.seats} used`}><Bar value={(people / plan.seats) * 100} /></SettingsRow>
          <SettingsRow label="Agent drafts" description={`${used} of ${plan.drafts} included this month`}><Bar value={(used / plan.drafts) * 100} /></SettingsRow>
          <SettingsRow label="Next invoice" description={b.renews || 'None scheduled'} compact={false}><Val strong>{money(next)}</Val></SettingsRow>
        </SettingsCard>
      </SettingsSection>
      <SettingsSection className="s-section" title="Payment">
        <SettingsCard flush>
          <SettingsRow label="Payment method" description={b.paymentMethod} onClick={() => openDialog(close => <PaymentDialog close={close} />)}><Val strong>Update</Val><Go /></SettingsRow>
          <SettingsRow label="Billing email" description="Invoices and receipts are sent here." onClick={() => openDialog(close => <EmailDialog close={close} />)}><Val strong>{b.billingEmail}</Val><Go /></SettingsRow>
        </SettingsCard>
      </SettingsSection>
      <SettingsSection className="s-section" title="Invoices">
        <SettingsCard flush>
          {invoices.length === 0 && <div className="s-empty">No invoices yet. They appear here after your first paid month.</div>}
          {invoices.map(inv => (
            <div key={inv.id} className="s-invoice" style={{ borderTop: inv === invoices[0] ? 0 : '1px solid var(--hairline)' }}>
              <div className="dt">{inv.date}</div>
              <div className="amt">{money(inv.amount)}</div>
              <div className="paid"><Icon name="statusDone" />{inv.status}</div>
              <Button kind="ghost" size="sm" style={{ marginRight: 6 }} onClick={() => openDialog(close => <InvoiceDialog close={close} inv={inv} plan={b.plan} />)}>View</Button>
            </div>
          ))}
        </SettingsCard>
      </SettingsSection>
    </Page>
  )
}

export function PlanDetails() {
  const ws = useStore(s => s.workspace)
  const { b, plan, people, used, next } = usePlan()
  const open = Math.max(0, plan.seats - people)
  return (
    <Page crumbs={{ to: '/settings/billing', label: 'Billing' }} title={`${b.plan} plan`} sub={<>{ws.name}<MetaGap />Monthly billing<MetaGap />USD</>}>
      <SettingsCard flush>
        <SettingsRow label="Members" description={`${people} active seat${people === 1 ? '' : 's'} at $${plan.price} per member`}><Val strong>{money(next)}</Val></SettingsRow>
        <SettingsRow label="Open seat" description={open ? `$${plan.seats * plan.price}/month total once the ${['', 'first', 'second', 'third', 'fourth', 'fifth'][plan.seats] ?? plan.seats + 'th'} member accepts.` : 'All seats are in use.'}><Val strong>{money(0)}</Val></SettingsRow>
        <SettingsRow label="Next invoice" description={b.renews || 'None scheduled'}><Val strong>{money(next)}</Val></SettingsRow>
      </SettingsCard>
      <SettingsSection className="s-section" title="Usage this month">
        <SettingsCard flush className="s-usage">
          <div className="l"><span>Member seats</span><span>{people} of {plan.seats}</span></div>
          <Bar full value={(people / plan.seats) * 100} />
          <div className="l"><span>Agent drafts</span><span>{used} of {plan.drafts}</span></div>
          <Bar full value={(used / plan.drafts) * 100} />
        </SettingsCard>
      </SettingsSection>
      <div className="s-actions" style={{ marginTop: 26 }}>
        <Button kind="primary" onClick={() => navigate('/settings/members')}>Manage members</Button>
      </div>
    </Page>
  )
}
