import { useState } from 'react'
import type { AiSource, Computer } from '../../../../shared/index.ts'
import { useStore } from '../../lib/store.ts'
import { api } from '../../lib/remote/index.ts'
import { AGENTS } from '../../lib/agent/computer.ts'
import { leganCommand } from '../../lib/agent/fixes.ts'
import { Icon, SettingsCard, SettingsRow, toast } from '../../design-system/index.ts'
import { AddressLines, useAddresses, type Addresses } from './addresses.tsx'
import { RowMenu } from './kit.tsx'
import { CopyChip, DetailSection, State } from './computerList.tsx'

const STATES = {
  ready: { tone: 'review', says: 'Ready' },
  off: { tone: 'neutral', says: 'Off' },
  key_refused: { tone: 'error', says: 'Key refused' },
  company_settings: { tone: 'error', says: 'Blocked' },
} as const

const COMPANY_SAYS: Record<AiSource['agent'], string> = {
  claude: `Company settings on this computer decide which AI ${AGENTS.claude.label} uses, so Legan sends no work here.`,
  codex: 'Your company’s settings for Codex can decide which AI it uses, so Legan doesn’t use this address.',
}

function SourceRow({ source, computer, addresses }: { source: AiSource; computer: Computer; addresses: Addresses }) {
  const [busy, setBusy] = useState(false)
  const { name, kind, host, model, state, agent } = source
  const { tone, says } = STATES[state]
  const off = state === 'off'
  const address = addresses.of(source.id)

  const turn = async () => {
    setBusy(true)
    try {
      await api().machines.setSource(computer.id, source.id, off)
      toast(off ? 'AI address turned on' : 'AI address turned off')
    } catch {
      toast('Couldn’t change it. Try again.', { tone: 'error' })
    }
    setBusy(false)
  }

  return (
    <SettingsRow className="pc-row pc-account" data-part={`source:${source.id}`} icon={<Icon name="bot" size={16} />} label={name}
      description={(
        <>
          <span className="pc-line">{[host, model, `works with ${AGENTS[agent].label}`].filter(Boolean).join(', ')}</span>
          {agent === 'codex' && <span className="pc-line">The address must speak OpenAI’s Responses API.</span>}
          <span className="pc-line">{kind === 'key' ? 'Costs money per use. Legan uses it only when you choose it.' : `Runs on ${computer.name}. Good for drafts and small jobs. Legan uses it only when you choose it.`}</span>
          {address && <AddressLines name={name} state={address} onCheck={() => addresses.check(source.id)} />}
          {state === 'company_settings' && <span className="pc-line">{COMPANY_SAYS[agent]}</span>}
          {state === 'key_refused' && <span className="pc-line">To give it a new key, add it again with the same name.</span>}
          {state === 'key_refused' && <span className="pc-run"><CopyChip text={leganCommand('source add', computer.os)} /></span>}
        </>
      )}>
      <State tone={tone}>{says}</State>
      <RowMenu label={`Actions for ${name}`} items={[{ id: 'turn', label: off ? 'Turn on' : 'Turn off', disabled: busy, onSelect: turn }]} />
    </SettingsRow>
  )
}

export function OwnSources({ computer }: { computer: Computer }) {
  const own = useStore(s => s.aiSources)?.filter(source => source.machine === computer.id) ?? []
  const addresses = useAddresses(computer.id, own.length ? JSON.stringify([computer.status, own.map(({ id, host, source }) => [id, host, source])]) : '')
  if (!own.length) return null
  const paid = own.some(source => source.kind === 'key')
  const says = `${paid ? 'The keys stay on this computer. Legan can’t show what an address costs you, and an address that keeps no cache costs the full price every turn. ' : ''}Searching the web may not work. Whoever runs an address can read what the work sends to it.`
  return (
    <DetailSection computer={computer} title="AI addresses you added" description={says}>
      <SettingsCard flush>
        {own.map(source => <SourceRow key={source.id} source={source} computer={computer} addresses={addresses} />)}
        <SettingsRow className="pc-row" data-part="source" label="Add, change or remove" description={<span className="pc-run"><CopyChip text={leganCommand('source', computer.os)} /></span>} />
      </SettingsCard>
    </DetailSection>
  )
}
