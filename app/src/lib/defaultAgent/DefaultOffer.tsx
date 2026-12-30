import { useLayoutEffect, useRef, type RefObject } from 'react'
import { Button, SettingsCard, SettingsRow } from '../../design-system/index.ts'
import { useAccounts } from '../accounts/accounts.ts'
import { AGENTS } from '../agent/computer.ts'
import { useStore } from '../store.ts'
import { defaultOffer, offerText, type Offer } from './defaultOffer.ts'
import { pickDefault } from './pickDefault.ts'

type Back = { focusAfter: RefObject<HTMLElement | null> }

function Shown({ offer, focusAfter }: { offer: Offer } & Back) {
  const button = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const [pressed, next] = [button.current, focusAfter.current]
    return () => { if (pressed && document.activeElement === pressed) next?.focus({ preventScroll: true }) }
  }, [focusAfter])
  const { title, text } = offerText(offer)
  return (
    <SettingsCard flush className="default-offer">
      <SettingsRow label={title} description={text}>
        <Button ref={button} kind="secondary" onClick={() => pickDefault(offer.agent)}>Use {AGENTS[offer.agent].label} by default</Button>
      </SettingsRow>
    </SettingsCard>
  )
}

export function DefaultOffer({ focusAfter }: Back) {
  const computer = useStore(s => s.computer)
  const computers = useStore(s => s.computers)
  const signIns = useStore(s => s.agentAccounts)
  const settings = useStore(s => s.settings)
  const conversation = useStore(s => s.conversation)
  const accounts = useAccounts()
  const offer = defaultOffer({ computer, computers, signIns, accounts, settings, conversation })
  return offer && <Shown offer={offer} focusAfter={focusAfter} />
}
