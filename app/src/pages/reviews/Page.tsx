import { useEffect, type ComponentProps } from 'react'
import type { Review } from '../../../../shared/index.ts'
import { pageLink } from '../../lib/pageLink.ts'
import { copyWithToast, Avatar, Button, EmptyState, IconButton, Menu, usePopover, toast, Panel } from '../../design-system/index.ts'
import { navigate, useRoute, hrefTo } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { Queue } from './Queue.tsx'
import { ReviewBody } from './screens.tsx'
import * as M from './model.ts'

type MenuItem = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, unknown[]>[number]

type ReviewsHomeProps = { query: { tab?: string | undefined } }

type ReviewPageProps = { params: { id: string }; query: Record<string, string> }

function useTab(current: string) {
  const reviews = M.useReviews(), as = M.useAs(), ui = M.useUi()
  const r = reviews.find(x => x.id === current)
  const natural = r ? M.tabOf(r, as) : null
  useEffect(() => { if (natural) M.setUi({ tab: natural }) }, [current, as]) // eslint-disable-line react-hooks/exhaustive-deps
  return ui.tab ?? natural ?? 'review'
}

export function ReviewsHome({ query }: ReviewsHomeProps) {
  const { path } = useRoute()
  const tab = path === '/reviews/created' ? 'created' : 'review'
  const reviews = M.useReviews(), as = M.useAs(), ui = M.useUi()
  useEffect(() => { if (query.tab === 'created' && path === '/reviews') navigate('/reviews/created', { replace: true }) }, [query.tab, path])
  useEffect(() => { M.setUi({ tab }) }, [tab])
  const n = M.buildQueue(reviews, as, tab, { ...ui, kind: 'all', showDone: false }).reduce((a, g) => a + g.items.length, 0)
  return (
    <>
      <Queue current={null} tab={tab} />
      <Panel>
        <EmptyState illustration={n ? 'reviewStack' : 'reviews'} variant="compact" title={n ? `${n} ${n === 1 ? 'review' : 'reviews'}` : 'Nothing to review'} />
      </Panel>
    </>
  )
}

function Header({ r, as }: { r: Review; as: string }) {
  const history = usePopover<HTMLButtonElement>(), more = usePopover<HTMLButtonElement>()
  const offline = useStore(s => s.reviewsOffline)
  const people = useStore(s => s.people)
  const me = useStore(s => s.session.me)
  const others = [...new Set([...(r.reviewers || []).filter(p => p.requested).map(p => p.person), r.creator, r.owner])].filter(p => p !== as && people.some(x => x.id === p))
  const editable = r.creator === as && r.kind === 'email' && ['draft', 'waiting', 'audience-approved', 'changes-requested', 'recovered'].includes(r.status) && !r.local && !r.conflict
  const gmailSim = r.kind === 'email' && r.audience && ['draft', 'waiting', 'audience-approved'].includes(r.status) && r.creator === as

  const copy = () => copyWithToast(pageLink(), 'Link copied')
  const rows: (MenuItem | false | null | '')[] = [
    { label: 'Copy link', icon: 'link', onSelect: copy },
    r.issue && { label: 'Open issue', icon: 'issues', onSelect: () => navigate('/issue/' + r.issue) },
    (editable || (r.revisions?.length ?? 0) > 1) && { separator: true },
    editable && { label: 'Edit draft', icon: 'edit', onSelect: () => navigate(`/review/${r.id}?view=edit`) },
    (r.revisions?.length ?? 0) > 1 && r.kind === 'email' && { label: 'Compare revisions', icon: 'clock', onSelect: () => navigate(`/review/${r.id}?view=compare`) },
    { separator: true },
    ...(as !== me ? [{ label: `Back to ${M.personName(me)}`, icon: 'user', onSelect: () => M.setAs(me) }] : []),
    ...others.filter(p => p !== me).map(p => ({ label: `Review as ${M.personName(p)}`, icon: 'user', onSelect: () => M.setAs(p) })),
    { separator: true },
    { label: offline ? 'Go online' : 'Work offline', icon: 'rvWifiOff', onSelect: () => { M.setOffline(!offline); toast(offline ? 'Back online' : 'Working offline') } },
    ...(gmailSim ? [{ separator: true }, { header: 'Simulate Gmail' },
      { label: 'Accepts all messages', checked: r.gmail === 'ok', onSelect: () => M.setGmail(r.id, 'ok') },
      { label: 'Delays, then fails 12', checked: r.gmail === 'partial', onSelect: () => M.setGmail(r.id, 'partial') }] : []),
  ]
  const items = rows.filter((x): x is MenuItem => Boolean(x))
  const revs = [...(r.revisions || [])].reverse()

  const chipLabel = r.kind === 'digest' ? M.personName(as) : `Reviewing as ${M.personName(as)}`
  return (
    <div className="rv-head-right">
      {as !== me
        ? <button className="rv-as" style={r.kind === 'digest' ? { marginRight: 27 } : undefined} onClick={() => M.setAs(me)} title={`Back to ${M.personName(me)}`}><Avatar id={as} size={20} />{chipLabel}</button>
        : r.issue && <a className="rv-link" href={hrefTo('/issue/' + r.issue)}>View issue</a>}
      <IconButton ref={history.ref} icon="detailsTop" label="Revision history" pressed={history.open} onClick={history.toggle} />
      <IconButton ref={more.ref} icon="more" label="More" pressed={more.open} onClick={more.toggle} />
      {history.open && (
        <Menu anchor={history.ref.current} onClose={history.close} align="end" width={260} items={[
          { header: 'Revisions' },
          ...revs.map(v => ({ label: `Revision ${v.n}, ${v.by === 'legan' ? 'Legan' : M.personName(v.by)}, ${v.at}`, checked: v.n === r.rev, onSelect: () => {
            if (r.revisions!.length < 2) { toast('This is the only revision'); return }
            navigate(`/review/${r.id}?view=compare&from=${v.n}`)
          } })),
        ]} />
      )}
      {more.open && <Menu anchor={more.ref.current} onClose={more.close} align="end" width={220} items={items} />}
    </div>
  )
}

export function ReviewPage({ params, query }: ReviewPageProps) {
  const r = M.useReview(params.id)
  const as = M.useAs()
  const tab = useTab(params.id)
  if (!r) {
    return (
      <>
        <Queue current={null} tab={tab} />
        <Panel title={<span className="rv-crumb">Reviews</span>}>
          <EmptyState illustration="reviews" variant="compact" title="Review not found"><Button onClick={() => navigate('/reviews')}>Back to reviews</Button></EmptyState>
        </Panel>
      </>
    )
  }
  return (
    <>
      <Queue current={r.id} tab={tab} />
      <Panel className="rv-page"
        title={<span className="rv-crumb"><a href={hrefTo(r.issue ? '/issue/' + r.issue : '/review/' + r.id)}>{r.id}</a><span className="sep">›</span><span className="t">{r.title}</span></span>}
        actions={<Header r={r} as={as} />}>
        <div className="rv-col" key={r.id + (query['view'] || '')}><ReviewBody r={r} as={as} query={query} /></div>
      </Panel>
    </>
  )
}
