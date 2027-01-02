import { officeOpen } from '../../../lib/available.ts'
import { useStore } from '../../../lib/store.ts'
import { AccountSide } from '../../../shell/AccountSide.tsx'

export const AccountAside = () => useStore(officeOpen) ? null : <AccountSide label="Factory" />
