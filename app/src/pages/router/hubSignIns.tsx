import type { ReactNode } from 'react'
import type { Hub } from '../../../../shared/index.ts'
import { Button, ModelLogo, SettingsRow } from '../../design-system/index.ts'
import { AGENTS } from '../../lib/agent/computer.ts'
import { useStore } from '../../lib/store.ts'
import { addHubAccount, askAboutAccount, chooseWork } from './HubAccountDialog.tsx'
import { isToConnect, removeAccount, signInWords, useQuestions } from './hubAccountActs.ts'
import { elsewhereText, isSet, linesOf, markOf, noteAnswer, signInsIn, titleOf, works, type SignIn } from './hubHeld.ts'
import { connect } from './hubConnect.ts'
import { useHubHolds } from './hubHolds.ts'
import { State } from './hubParts.tsx'
import { useMyComputers } from './mine.ts'

function SignInRow({ hub, name, account }: { hub: string; name: string; account: SignIn }) {
  const { agent } = account
  const title = titleOf(account)
  const again = signInWords(account)
  const uses = useStore(s => isSet(hub, account, s.computer.routes))
  const connects = isToConnect(account)
  return (
    <SettingsRow className="pc-row pc-account" data-part={`held:${agent}`} icon={<ModelLogo agent={agent} />} label={title}
      description={linesOf(account, name, new Date()).map(line => <span key={line} className="pc-line">{line}</span>)}>
      <State {...markOf(account)} />
      {again && <Button size="sm" aria-label={`${again}: ${title}`} onClick={() => addHubAccount(hub, agent)}>{again}</Button>}
      {(works(account) || uses) && <Button size="sm" aria-label={`Choose work: ${title}`} onClick={() => chooseWork(hub, account.source!)}>Choose work</Button>}
      {connects && <Button size="sm" aria-label={`Connect ${title}`} onClick={() => connect(hub, name, account)}>Connect</Button>}
      {!connects && <Button size="sm" kind="ghost" aria-label={`Remove ${title} from the hub`} onClick={() => removeAccount(hub, name, account)}>Remove</Button>}
    </SettingsRow>
  )
}

export function useSignIns({ machine, accounts: own }: Hub): { signIns: SignIn[]; rows: ReactNode; known: boolean } {
  const { holds, known, failed, again } = useHubHolds(machine)
  const computers = useMyComputers()
  const question = useQuestions(machine, holds)
  const computer = computers.find(({ id }) => id === machine)
  if (failed) return {
    signIns: [], known,
    rows: <SettingsRow className="pc-row" label="Signed-in accounts" description={<span role="alert" className="pc-problem">{failed}</span>}><Button size="sm" onClick={again}>Try again</Button></SettingsRow>,
  }
  if (!holds || !computer) return { signIns: [], rows: null, known }
  const { name } = computer
  const signIns = signInsIn(holds.accounts, new Set(own.map(({ id }) => id)))
  const agents = [...new Set(signIns.filter(({ kind }) => kind === 'subscription').map(({ agent }) => agent))]
  return {
    signIns, known,
    rows: <>
      {signIns.map(account => <SignInRow key={account.id} hub={machine} name={name} account={account} />)}
      {signIns.map(account => ({ account, asks: question(account) })).map(({ account, asks }) => asks && (
        <SettingsRow key={`ask ${account.id}`} className="pc-row" data-part={`ask:${account.agent}`} label={asks} description="Until you choose, nothing changes.">
          <Button size="sm" kind="ghost" aria-label={`Not now: ${account.name}`} onClick={() => noteAnswer(machine, account)}>Not now</Button>
          <Button size="sm" aria-label={`Choose work for ${account.name}`} onClick={() => askAboutAccount(machine, account.source!)}>Choose</Button>
        </SettingsRow>
      ))}
      {agents.map(agent => <SettingsRow key={`elsewhere ${agent}`} className="pc-row" label={`${AGENTS[agent].label} on your other computers`} description={elsewhereText(agent, name)} />)}
    </>,
  }
}
