import { useEffect } from 'react'
import { Avatar, Button, EmptyState, IconButton, Menu, usePopover, toast, Panel } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import { Queue } from './Queue.jsx'
import { ReviewBody } from './screens.jsx'
import * as M from './model.js'

function useTab(current, queryTab) {
  const reviews = M.useReviews(), as = M.useAs(), ui = M.useUi()
  const r = reviews.find(x => x.id === current)
  const natural = r ? M.tabOf(r, as) : null
  const created = M.tabCount(reviews, as, 'created')
  useEffect(() => { if (queryTab === 'review' || queryTab === 'created') M.setUi({ tab: queryTab }) }, [queryTab])
  useEffect(() => { if (natural) M.setUi({ tab: natural }) }, [current, as]) // eslint-disable-line
  return ui.tab ?? natural ?? (created > 0 ? 'created' : 'review')
}

export function ReviewsHome({ query }) {
  const tab = useTab(null, query.tab)
  const reviews = M.useReviews(), as = M.useAs(), ui = M.useUi()
  const n = M.buildQueue(reviews, as, tab, { ...ui, showDone: false }).reduce((a, g) => a + g.items.length, 0)
  return (
    <>
      <Queue current={null} tab={tab} />
      <Panel>
        <EmptyState icon="railReviews" title={n ? `${n} review${n === 1 ? '' : 's'} to check` : 'No reviews'} text={n ? 'Pick one from the list to start.' : 'Drafts that need your approval show up here.'} />
      </Panel>
    </>
  )
}

function Header({ r, as }) {
  const history = usePopover(), more = usePopover()
  const offline = useStore(s => s.reviewsOffline)
  const people = useStore(s => s.people)
  const me = 'mv'
  const others = [...new Set([...(r.reviewers || []).filter(p => p.requested).map(p => p.person), r.creator, r.owner])].filter(p => p !== as && people.some(x => x.id === p))
  const editable = r.creator === as && r.kind === 'email' && ['draft', 'waiting', 'audience-approved', 'changes-requested', 'recovered'].includes(r.status) && !r.local && !r.conflict
  const gmailSim = r.kind === 'email' && r.audience && ['draft', 'waiting', 'audience-approved'].includes(r.status) && r.creator === as

  const copy = () => { navigator.clipboard?.writeText(location.href); toast('Link copied') }
  const items = [
    { label: 'Copy link', icon: 'link', onSelect: copy },
    r.issue && { label: 'Open issue', icon: 'issues', onSelect: () => navigate('/issue/' + r.issue) },
    (editable || r.revisions?.length > 1) && { separator: true },
    editable && { label: 'Edit draft', icon: 'edit', onSelect: () => navigate(`/review/${r.id}?view=edit`) },
    r.revisions?.length > 1 && r.kind === 'email' && { label: 'Compare revisions', icon: 'clock', onSelect: () => navigate(`/review/${r.id}?view=compare`) },
    { separator: true },
    ...(as !== me ? [{ label: `Back to ${M.personName(me)}`, icon: 'user', onSelect: () => M.setAs(me) }] : []),
    ...others.filter(p => p !== me).map(p => ({ label: `Review as ${M.personName(p)}`, icon: 'user', onSelect: () => M.setAs(p) })),
    { separator: true },
    { label: offline ? 'Go online' : 'Work offline', icon: 'rvWifiOff', onSelect: () => { M.setOffline(!offline); toast(offline ? 'Back online' : 'Working offline') } },
    ...(gmailSim ? [{ separator: true }, { header: 'Simulate Gmail' },
      { label: 'Accepts all messages', checked: r.gmail === 'ok', onSelect: () => M.setGmail(r.id, 'ok') },
      { label: 'Delays, then fails 12', checked: r.gmail === 'partial', onSelect: () => M.setGmail(r.id, 'partial') }] : []),
  ].filter(Boolean)
  const revs = [...(r.revisions || [])].reverse()

  const chipLabel = r.kind === 'digest' ? M.personName(as) : `Reviewing as ${M.personName(as)}`
  return (
    <div className="rv-head-right">
      {as !== me
        ? <button className="rv-as" style={r.kind === 'digest' ? { marginRight: 27 } : undefined} onClick={() => M.setAs(me)} title={`Back to ${M.personName(me)}`}><Avatar id={as} size={20} />{chipLabel}</button>
        : r.issue && <a className="rv-link" href={'#/issue/' + r.issue}>View issue</a>}
      <IconButton ref={history.ref} icon="detailsTop" label="Revision history" pressed={history.open} onClick={history.toggle} />
      <IconButton ref={more.ref} icon="more" label="More" pressed={more.open} onClick={more.toggle} />
      {history.open && (
        <Menu anchor={history.ref.current} onClose={history.close} align="end" width={260} items={[
          { header: 'Revisions' },
          ...revs.map(v => ({ label: `Revision ${v.n} · ${v.by === 'legan' ? 'Legan' : M.personName(v.by)} · ${v.at}`, checked: v.n === r.rev, onSelect: () => {
            if (r.revisions.length < 2) { toast('This is the only revision'); return }
            navigate(`/review/${r.id}?view=compare&from=${v.n}`)
          } })),
        ]} />
      )}
      {more.open && <Menu anchor={more.ref.current} onClose={more.close} align="end" width={220} items={items} />}
    </div>
  )
}

export function ReviewPage({ params, query }) {
  const r = M.useReview(params.id)
  const as = M.useAs()
  const tab = useTab(params.id)
  const gmailUp = useStore(s => s.connections?.find(c => c.id === 'gmail')?.status === 'connected')
  useEffect(() => { if (r?.status === 'failed' && gmailUp) M.reconnectGmail(r.id) }, [r?.status, gmailUp]) // eslint-disable-line
  if (!r) {
    return (
      <>
        <Queue current={null} tab={tab} />
        <Panel title={<span className="rv-crumb">Reviews</span>}>
          <EmptyState title="Review not found" text="This review was moved or never existed."><Button onClick={() => navigate('/reviews')}>Back to reviews</Button></EmptyState>
        </Panel>
      </>
    )
  }
  return (
    <>
      <Queue current={r.id} tab={tab} />
      <Panel
        title={<span className="rv-crumb"><a href={r.issue ? '#/issue/' + r.issue : '#/review/' + r.id}>{r.id}</a><span className="sep">›</span><span className="t">{r.title}</span></span>}
        actions={<Header r={r} as={as} />}>
        <div className="rv-col" key={r.id + (query.view || '')}><ReviewBody r={r} as={as} query={query} /></div>
      </Panel>
    </>
  )
}
