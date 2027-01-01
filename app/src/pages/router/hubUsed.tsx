import type { HubUse } from '../../../../shared/index.ts'
import { Button, EmptyState, Icon, Inline, SettingsCard, SettingsPage, SettingsRow, SettingsSection } from '../../design-system/index.ts'
import { anyAgent } from '../../lib/agent/computer.ts'
import { hubSources } from '../../lib/hubs/hubs.ts'
import { useTime } from '../../lib/presentation.ts'
import { useStore } from '../../lib/store.ts'
import { newestOf } from './countsLater.ts'
import { offersOf, usedView, type UsedView } from './hubFacts.ts'
import { BackToRouter, Command, State, UsedFor } from './hubParts.tsx'
import { HUB_WORDS, OWN_GROUPINGS, thisWeek, weekLine } from './hubTokens.ts'
import { Tokens, useCountsAfter, useHubWeek, type WeekRead } from './hubUsage.tsx'
import { useMyComputers } from './mine.ts'
import { ROUTER, usedHubPath } from './moved.ts'
import { useTimePassed } from '../../lib/timePassed/useTimePassed.ts'

const withRequests = ({ state, line }: UsedView, { answer }: WeekRead): string => (state === 'answers' || state === 'limited') && answer?.week ? `${line} ${weekLine(answer.week)}`.trim() : line

const useCountsOf = ({ machine, mark }: HubUse): string =>
  `${useCountsAfter(useStore(s => newestOf((s.agentRuns ?? []).filter(run => run.machine === machine && hubSources(mark).some(source => run.choice?.source === source)).map(({ endedAt }) => endedAt))))}`

export function UsedHubRow({ use }: { use: HubUse }) {
  const computers = useMyComputers()
  const time = useTime()
  const view = usedView(use, computers, useTimePassed([use.limited?.until]))
  const week = useHubWeek(use.machine, thisWeek(), 'used', useCountsOf(use))
  return <SettingsRow className="pc-row" to={usedHubPath(use.machine)} label={view.title} description={time(withRequests(view, week))}><State tone={view.tone} label={view.label} /><Icon name="chevronRight" /></SettingsRow>
}

function WayOn({ state, owner, computer }: UsedView) {
  if (state === 'silent') {
    return <SettingsCard flush><SettingsRow className="pc-row" label={`Ask ${owner} to check the hub`} description="Its computer may be asleep, or the hub may be off. Work you send through it waits until it answers." /></SettingsCard>
  }
  if (state === 'limited') {
    return <SettingsCard flush><SettingsRow className="pc-row" label={`Ask ${owner} for a higher limit, or wait`} description="Its owner limits what you can use. Work you send through it waits until your limit starts again." /></SettingsCard>
  }
  if (state !== 'refused') return null
  return (
    <SettingsCard flush>
      <SettingsRow className="pc-row" label={`Ask ${owner} for a new code`} description={`${computer} needs one to join again. Run this in Terminal there, then choose the hub again in What goes where.`} />
      <Command name="Join again" args="join" />
      <SettingsRow className="pc-row" label="Or stop using this hub" description="This deletes the old key and takes the hub off this page." />
      <Command name="Leave" args="leave" />
    </SettingsCard>
  )
}

function Offers({ use, view }: { use: HubUse; view: UsedView }) {
  const offers = offersOf(use.forms)
  const [name, by] = view.state !== 'answers' && !use.forms.length ? ['Not known yet', 'This shows once the hub answers.']
    : [`No account for ${anyAgent('hub')}`, `Ask ${view.owner} to turn one on or add one.`]
  return (
    <SettingsSection className="s-section" title="What it offers">
      <SettingsCard flush>{(offers.length ? offers : [{ name, by }]).map(one => <SettingsRow key={one.name} className="pc-row" label={one.name} description={one.by} />)}</SettingsCard>
    </SettingsSection>
  )
}

export function UsedHubPage({ id }: { id: string }) {
  const computers = useMyComputers()
  const use = useStore(s => s.hubUses?.find(one => one.machine === id))
  const now = useTimePassed([use?.limited?.until])
  if (use) return <UsedHub use={use} view={usedView(use, computers, now)} />
  return (
    <SettingsPage className="s-page">
      <EmptyState title="Hub not found" text="This computer may have stopped using it, or it was removed." action={<Button to={ROUTER}>Back to Router</Button>} />
    </SettingsPage>
  )
}

function UsedHub({ use, view }: { use: HubUse; view: UsedView }) {
  const { title, tone, label, computer, state } = view
  const current = thisWeek()
  const time = useTime()
  const newest = useCountsOf(use)
  const now = useHubWeek(use.machine, current, 'used', newest)
  return (
    <SettingsPage className="s-page" title={title} above={<BackToRouter />} description={<Inline gap={3} wrap><State tone={tone} label={label} /><span className="pc-line">{time(withRequests(view, now))}</span></Inline>}>
      <SettingsSection className="s-section" aria-label="Using this hub">
        <WayOn {...view} />
        <SettingsCard flush>
          <SettingsRow className="pc-row" label="Its owner can read what you send and what comes back, and can change the answers" description={`${anyAgent('hub')} on ${computer} acts on those answers. The hub is on its owner’s computer. They choose its accounts and pay for what you use.`} />
        </SettingsCard>
        {state !== 'refused' && <UsedFor hub={use.mark} none="No kind of work is set to use this hub. Choose it there for the work you want to send through it." />}
      </SettingsSection>
      {state !== 'refused' && <Offers use={use} view={view} />}
      <Tokens key={current} id={use.machine} call="used" groupings={OWN_GROUPINGS} words={HUB_WORDS} current={current} now={now} newest={newest} description={<span className="pc-line">{`This counts requests from ${computer} through another person’s hub, also those from your own tools.`}</span>} />
      {state !== 'refused' && (
        <SettingsSection className="s-section" title="Stop using this hub">
          <SettingsCard flush>
            <SettingsRow className="pc-row" label={`Open Terminal on ${computer}`} description="This ends its access and deletes its key. New work goes as if you had never chosen this hub. Work that waits for it and open conversations stay until you choose another account for them. To join again, you need a new code." />
            <Command name="Terminal" args="leave" />
          </SettingsCard>
        </SettingsSection>
      )}
    </SettingsPage>
  )
}
