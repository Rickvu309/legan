import { Sidebar } from '../../../design-system/index.ts'
import { officeOpen } from '../../../lib/available.ts'
import { useStore } from '../../../lib/store.ts'
import { AccountBar } from '../../../shell/AccountBar.tsx'
import { SIDEBARS } from '../../../shell/home.ts'

export function AccountAside() {
  const office = useStore(officeOpen)
  return office ? null : <Sidebar {...SIDEBARS.factory} label="Factory" navigation toggle><div className="fac-below fac-alone"><AccountBar /></div></Sidebar>
}
