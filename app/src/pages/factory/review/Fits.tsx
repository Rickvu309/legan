import type { FitsUnknown, WorkAttempt, WorkFits } from '../../../../../shared/index.ts'
import { useStore } from '../../../lib/store.ts'
import { whenText } from '../kit/clock.ts'
import { onGitHub } from '../kit/repository.ts'
import { VisibleText } from './changes/parts.tsx'
import { mergedSince, mergedWords } from './mergedSince.ts'

const WHY: Record<FitsUnknown, (machine: string) => string> = {
  not_fetched: machine => `${machine} couldn’t get the newest commits of that branch.`,
  git_old: machine => `Comparing needs Git 2.38 or newer on ${machine}.`,
  too_slow: () => 'Comparing took too long.',
  history: machine => `The history that the two share isn’t all on ${machine}.`,
  failed: () => 'Git gave no clear answer.',
  gone: machine => `The commit of this build is no longer on ${machine}.`,
}

const NONE: never[] = []

const Name = ({ text }: { text: string }) => <code><bdi><VisibleText text={text} /></bdi></code>

export function Fits({ fits, attempt }: { fits: WorkFits; attempt: Pick<WorkAttempt, 'id' | 'order' | 'repository' | 'target'> }) {
  const orders = useStore(s => s.workOrders) ?? NONE
  const deliveries = useStore(s => s.workDeliveries) ?? NONE
  const merged = mergedSince(attempt, fits, { orders, deliveries })
  const branch = <Name text={fits.branch} />
  return (
    <div className="fac-rv-fits" role="group" aria-label="Conflicts with the default branch">
      {fits.answer === 'yes' && <p>Git finds no conflicting lines with {branch}.</p>}
      {fits.answer === 'no' && (
        <>
          <p>These files conflict with {branch}:</p>
          <ul>{fits.files.map((file, i) => <li key={i}><Name text={file} /></li>)}{fits.more && <li>and {fits.more.toLocaleString('en-US')} more</li>}</ul>
          <p>{onGitHub(attempt.repository) ? 'You can solve this in the pull request.' : 'You can solve this when you merge the branch of this build.'}</p>
        </>
      )}
      {fits.answer === 'unknown' && <p>Legan doesn’t know whether this conflicts with {branch}. {WHY[fits.why](attempt.target.machineName)}</p>}
      {fits.answer !== 'unknown' && <p className="fac-rv-fits-at">{fits.answer === 'yes' && 'Changes in different files can still affect each other. '}Compared {whenText(fits.at, { mid: true })}, with <code>{fits.commit.slice(0, 7)}</code>.</p>}
      {merged.length > 0 && <p>{mergedWords(merged)}</p>}
    </div>
  )
}
