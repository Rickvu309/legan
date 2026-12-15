import { useState } from 'react'
import { useStore, update } from '../../lib/store.js'
import { navigate } from '../../lib/router.js'
import { Button, Icon, Dialog, openDialog, toast } from '../../design-system'
import { Page, Section, Card, Row, Go, Val, Bar, Dot, setIn, download, logAudit, me, AutoInput } from './kit.jsx'

export const PLANS = {
  Free: { price: 0, seats: 3, drafts: 50, blurb: 'Up to 3 members and 50 agent drafts a month' },
  Team: { price: 12, seats: 5, drafts: 300, blurb: '$12 per member per month, 5 seats, 300 agent drafts' },
  Business: { price: 24, seats: 25, drafts: 1000, blurb: '$24 per member per month, 25 seats, 1,000 agent drafts' },
}
const money = n => '$' + n.toFixed(2)

function usePlan() {
  const b = useStore(s => s.settings.billing)
  const people = useStore(s => s.people).length
  const used = useStore(s => s.settings.agent.draftsUsed)
  const plan = PLANS[b.plan] || PLANS.Team
  return { b, plan, people, used, next: plan.price * people }
}

function ChangePlan({ close }) {
  const b = useStore(s => s.settings.billing)
  const people = useStore(s => s.people).length
  const [pick, setPick] = useState(b.plan)
  const tooSmall = PLANS[pick].seats < people
  const apply = () => {
    if (pick === b.plan || tooSmall) return
    setIn('billing', { plan: pick, renews: pick === 'Free' ? '' : 'Feb 1, 2027' })
    logAudit(me().id, `Changed the plan to ${pick}`)
    toast(`Switched to the ${pick} plan`)
    close()
  }
  return (
    <Dialog onClose={close} width={520} title="Change plan" className="s-dlg"
      footer={<>
        <Button kind="ghost" onClick={() => { close(); navigate('/settings/billing/plan') }} style={{ marginRight: 'auto' }}>Plan details</Button>
        <Button kind="ghost" onClick={close}>Cancel</Button>
        <Button kind="primary" disabled={pick === b.plan || tooSmall} onClick={apply}>Change plan</Button>
      </>}>
      <div className="dialog-body" style={{ paddingTop: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ marginBottom: 6 }}>Billing changes apply from the next invoice.</div>
        {Object.entries(PLANS).map(([name, p]) => {
          const blocked = p.seats < people
          return (
            <button key={name} type="button" role="radio" aria-checked={pick === name} aria-disabled={blocked || undefined} className="s-plan" onClick={() => !blocked && setPick(name)}>
              <span className="s-radio" />
              <div><div className="a">{name}{b.plan === name ? ' · Current' : ''}</div><div className="b">{blocked ? `Remove ${people - p.seats} member${people - p.seats === 1 ? '' : 's'} to switch. ${p.blurb}.` : p.blurb}</div></div>
              <span className="p">{p.price ? `$${p.price}` : 'Free'}</span>
            </button>
          )
        })}
      </div>
    </Dialog>
  )
}

function PaymentDialog({ close }) {
  const [num, setNum] = useState('')
  const [exp, setExp] = useState('')
  const [err, setErr] = useState('')
  const save = () => {
    const digits = num.replace(/\s+/g, '')
    if (!/^\d{13,19}$/.test(digits)) return setErr('Enter a valid card number')
    if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test(exp)) return setErr('Enter the expiry as MM/YY')
    const brand = digits[0] === '4' ? 'Visa' : digits[0] === '5' ? 'Mastercard' : 'Card'
    setIn('billing', { paymentMethod: `${brand} ending ${digits.slice(-4)}` })
    toast('Payment method updated')
    close()
  }
  return (
    <Dialog onClose={close} width={460} title="Update payment method" className="s-dlg"
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={save}>Save card</Button></>}>
      <div className="dialog-body" style={{ paddingTop: 0 }}>
        <div className="fl">Card number</div>
        <AutoInput className="s-input" inputMode="numeric" autoComplete="cc-number" placeholder="1234 5678 9012 3456" value={num} aria-label="Card number" onChange={e => { setNum(e.target.value); setErr('') }} />
        <div className="fl">Expiry</div>
        <input className="s-input" style={{ width: 120 }} autoComplete="cc-exp" placeholder="MM/YY" value={exp} aria-label="Expiry" maxLength={5} onChange={e => { setExp(e.target.value); setErr('') }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save() } }} />
        {err && <div className="s-err" style={{ padding: '8px 0 0' }}>{err}</div>}
      </div>
    </Dialog>
  )
}

function EmailDialog({ close }) {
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
        <AutoInput className={'s-input' + (err ? ' error' : '')} value={v} aria-label="Billing email" onChange={e => { setV(e.target.value); setErr('') }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save() } }} />
        {err && <div className="s-err" style={{ padding: '8px 0 0' }}>{err}</div>}
      </div>
    </Dialog>
  )
}

function InvoiceDialog({ close, inv, plan }) {
  return (
    <Dialog onClose={close} width={460} title={`Invoice ${inv.date}`} className="s-dlg"
      footer={<>
        <Button kind="ghost" onClick={close}>Close</Button>
        <Button kind="primary" onClick={() => { download(`${inv.id}.txt`, `Legan invoice\nDate: ${inv.date}\nPlan: ${plan}\nAmount: ${money(inv.amount)}\nStatus: ${inv.status}\n`, 'text/plain'); toast('Receipt downloaded') }}>Download receipt</Button>
      </>}>
      <div className="dialog-body" style={{ paddingTop: 0 }}>
        <div className="s-card" style={{ marginTop: 4 }}>
          <Row label="Plan" compact><Val>{plan}</Val></Row>
          <Row label="Amount" compact><Val>{money(inv.amount)}</Val></Row>
          <Row label="Status" compact><Val>{inv.status}</Val></Row>
        </div>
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
      <Section title="Plan">
        <Card>
          <Row label={b.plan} help={plan.price ? `$${plan.price} per member per month` : 'Free for up to 3 members'}>
            <Button style={{ width: 108 }} onClick={() => openDialog(close => <ChangePlan close={close} />)}>Change plan</Button>
          </Row>
          <Row label="Seats" help={`${people} of ${plan.seats} used`}><Bar value={(people / plan.seats) * 100} /></Row>
          <Row label="Agent drafts" help={`${used} of ${plan.drafts} included this month`}><Bar value={(used / plan.drafts) * 100} /></Row>
          <Row label="Next invoice" help={b.renews || 'None scheduled'} compact={false}><Val strong>{money(next)}</Val></Row>
        </Card>
      </Section>
      <Section title="Payment">
        <Card>
          <Row label="Payment method" help={b.paymentMethod} onClick={() => openDialog(close => <PaymentDialog close={close} />)}><Val strong>Update</Val><Go /></Row>
          <Row label="Billing email" help="Invoices and receipts are sent here." onClick={() => openDialog(close => <EmailDialog close={close} />)}><Val strong>{b.billingEmail}</Val><Go /></Row>
        </Card>
      </Section>
      <Section title="Invoices">
        <Card>
          {invoices.length === 0 && <div className="s-empty" style={{ padding: '28px 16px' }}>No invoices yet</div>}
          {invoices.map(inv => (
            <div key={inv.id} className="s-invoice" style={{ borderTop: inv === invoices[0] ? 0 : '.5px solid #e6e6e7' }}>
              <div className="dt">{inv.date}</div>
              <div className="amt">{money(inv.amount)}</div>
              <div className="paid"><Icon name="statusDone" />{inv.status}</div>
              <button type="button" className="btn ghost sm" style={{ marginRight: 6 }} onClick={() => openDialog(close => <InvoiceDialog close={close} inv={inv} plan={b.plan} />)}>View</button>
            </div>
          ))}
        </Card>
      </Section>
    </Page>
  )
}

export function PlanDetails() {
  const ws = useStore(s => s.workspace)
  const { b, plan, people, used, next } = usePlan()
  const open = Math.max(0, plan.seats - people)
  return (
    <Page title={`${b.plan} plan`} sub={<>{ws.name}<Dot />Monthly billing<Dot />USD</>}>
      <Card style={{ marginTop: 33 }}>
        <Row label="Members" help={`${people} active seat${people === 1 ? '' : 's'} at $${plan.price} per member`}><Val strong>{money(next)}</Val></Row>
        <Row label="Open seat" help={open ? `$${plan.seats * plan.price}/month total once the ${['', 'first', 'second', 'third', 'fourth', 'fifth'][plan.seats] ?? plan.seats + 'th'} member accepts.` : 'All seats are in use.'}><Val strong>{money(0)}</Val></Row>
        <Row label="Next invoice" help={b.renews || 'None scheduled'}><Val strong>{money(next)}</Val></Row>
      </Card>
      <Section title="Usage this month" style={{ marginTop: 24.6 }} gap={8.6}>
        <Card className="s-usage">
          <div className="l"><span>Member seats</span><span>{people} of {plan.seats}</span></div>
          <Bar full value={(people / plan.seats) * 100} />
          <div className="l"><span>Agent drafts</span><span>{used} of {plan.drafts}</span></div>
          <Bar full value={(used / plan.drafts) * 100} />
        </Card>
      </Section>
      <div className="s-actions" style={{ marginTop: 26 }}>
        <Button onClick={() => navigate('/settings/billing')}>Back to billing</Button>
        <Button kind="primary" onClick={() => navigate('/settings/members')}>Manage members</Button>
      </div>
    </Page>
  )
}
