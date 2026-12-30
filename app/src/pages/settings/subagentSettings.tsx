import { useAccounts } from '../../lib/accounts/accounts.ts'
import { newAgent } from '../../lib/firstPick/newAgent.ts'
import { getState, useStore } from '../../lib/store.ts'
import { defaultOf, forSubagents, setSubagents, useSubagentsHere, withUse, type ForSubagents } from '../../lib/subagents/subagents.ts'
import { SettingsCard, SettingsRow, SettingsSection, Toggle } from '../../design-system/index.ts'

const WHAT = 'A sub-agent is another chat that an agent starts to do a part of your work. Up to 3 work at once, so your plans are used up faster. With your own API key, each one costs money.'

function lineOf({ account, costs }: ForSubagents, isDefault: boolean): string | null {
  if (costs) return `${account.hub?.guest ? 'Belongs to someone else.' : account.paid ? 'Costs money.' : 'May cost money.'} ${isDefault ? 'You chose it for sub-agents in Router.' : 'Used only if you choose it for sub-agents in Router.'}`
  if (!isDefault && newAgent(getState(), account)) return 'Sub-agents can use it after you choose it once yourself.'
  return account.stops ? `${account.stops}.` : null
}

export function SubagentSettings() {
  const here = useSubagentsHere()
  const accounts = useAccounts()
  const computer = useStore(s => s.computer)
  useStore(s => s.agentRuns)
  if (!here) return null
  const settings = computer.subagents
  const chosen = defaultOf(computer)
  const list = forSubagents(accounts, settings)
  const free = list.filter(one => !one.costs)
  const onlyNamed = !chosen && free.length > 0 && free.every(one => !one.use)
  return (
    <>
      <SettingsSection className="s-section" title="Sub-agents">
        <SettingsCard flush>
          <SettingsRow label="Let agents start sub-agents" description={WHAT}>
            <Toggle size="lg" checked={!!settings?.on} onChange={on => setSubagents(now => ({ ...now, on }))} label="Let agents start sub-agents" />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
      {settings?.on && list.length > 0 && (
        <SettingsSection className="s-section" title="AI that sub-agents may use" description={<span role="status">{onlyNamed ? 'Agents can use only an AI that you name in your message.' : 'Your work goes to each company that is on.'}</span>}>
          <SettingsCard flush>
            {list.map(one => (
              <SettingsRow key={one.account.source} label={one.label} description={lineOf(one, one.account.source === chosen?.source)}>
                {!one.costs && <Toggle size="lg" checked={one.use} label={`${one.label} for sub-agents`}
                  onChange={use => setSubagents(now => withUse(now, one.account.source, use, accounts))} />}
              </SettingsRow>
            ))}
          </SettingsCard>
        </SettingsSection>
      )}
    </>
  )
}
