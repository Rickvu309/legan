const BRIEF: Readonly<Record<string, string>> = {
  'Joins when it’s back': 'Joins later',
  'Legan is paused': 'Paused',
  'Legan updates first': 'Updates first',
  'Waits for the setup': 'After setup',
  'Waits for the hub': 'Waits for hub',
  'Asks again by itself': 'Asks again',
  'Open Tailscale there': 'Open Tailscale',
  'Can’t read Tailscale': 'Can’t read it',
  'Changes when you move': 'Not moved yet',
  'Changes over…': 'Changing…',
  'Changes over when it’s back': 'Changes later',
  'Changes over when the hub is on': 'Waits for hub',
  'Goes back when it’s back online': 'Returns later',
  'Goes back when the hub is on': 'Waits for hub',
  'Turns off its hub last': 'Turns off last',
  'Stays a hub of its own': 'Keeps its hub',
  'Its hub is still on': 'Hub still on',
  'Its hub is offline': 'Hub offline',
  'Its hub doesn’t answer now': 'No answer',
  'Uses another hub': 'Other hub',
  'Uses a teammate’s hub': 'Other hub',
  'Tailscale is off': 'Tailscale off',
  'Tailscale isn’t installed': 'Not installed',
  'Signed out of Tailscale': 'Signed out',
  'Tailscale sign-in ended': 'Sign-in ended',
  'Waits for an admin': 'Needs admin',
  'Other Tailscale network': 'Other network',
  'Has a tag in Tailscale': 'Has a tag',
  'Passes on another network': 'Refused',
  'Not found in Tailscale': 'Not found',
  'Another device in Tailscale': 'Other device',
  'Removed on the hub': 'Removed',
  'Computer is offline': 'Offline',
  'Legan is too old': 'Too old',
  'The hub runs Windows': 'Refused',
  'Couldn’t connect': 'No connection',
  'Sign-in has ended': 'Sign-in ended',
  'Sign-in has expired': 'Sign-in ended',
  'New sign-in to check': 'New sign-in',
  'Refused by its provider': 'Refused',
  'Its program is missing': 'No program',
  'Its key has expired': 'Key expired',
  'Only for your own tools': 'Own tools',
  'Not used this week': 'Not used',
  'Limit has reset': 'Limit reset',
  'Couldn’t check it': 'Not checked',
}

export const brief = (text: string): string => BRIEF[text] ?? text
  .replace(/% left .*$/, '% left')
  .replace(/ this week$/, '')
  .replace(/^Rests until ([^,]*).*$/, 'Until $1')
  .replace(/^Uses /, '')

const LETTER = 6
const DOT = 14

export const fitting = (text: string, room: number, dot: boolean): string => text.length * LETTER + (dot ? DOT : 0) >= room ? brief(text) : text

const HEADING = { wide: 14, small: 11.7 }
const PADDING = 32

export function headingIn(room: number, small: boolean, { title, short }: { title: string; short: string | null }): string {
  const letters = title.length + (title.match(/[^\p{Ll}\s]|[mw]/gu)?.length ?? 0)
  return short && letters * HEADING[small ? 'small' : 'wide'] >= room - (small ? PADDING : 0) ? short : title
}
