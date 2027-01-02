import type { HubRefusalReason } from '../../../../../shared/index.ts'
import { cutText } from '../../../lib/cutText.ts'

const LONGEST = 28

export const shortName = (name: string): string => cutText(name, LONGEST)

export const and = (names: readonly string[]): string => new Intl.ListFormat('en-GB').format(names.map(shortName))

export const INSTALL = 'Install Tailscale'
export const APPROVE = 'Approve'
export const AGAIN = 'Try again'
export const ADD = 'Add'

export const REFUSED: Record<HubRefusalReason, string> = {
  other_user: 'Other Tailscale network',
  tagged: 'Has a tag in Tailscale',
  subnet_router: 'Passes on another network',
  not_found: 'Not found in Tailscale',
  tailscale_off: 'Tailscale is off',
  other_device: 'Another device in Tailscale',
  removed_on_hub: 'Removed on the hub',
  too_old: 'Legan needs an update',
  windows_hub: 'The hub runs Windows',
}
