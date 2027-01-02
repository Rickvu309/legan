import type { Computer } from '../../../../shared/index.ts'

type Known = Partial<Pick<Computer, 'notTaken' | 'updateCommand'>>

const COMMAND = 'The computer’s page shows the command for the update.'
const RUN = `${COMMAND} Run it on that computer`

const UPDATES = {
  compares: ['It updates itself when it is idle.', COMMAND, 'It can compare there once it is updated.'],
  no_work: ['It updates by itself when no Legan work runs on it. Its page says if you can update it now.', COMMAND, 'It works there once Legan on that computer is updated.'],
  ask_again: ['It updates itself when it is idle, so ask again later.', `${RUN}, then ask again.`, 'A new question can read it once Legan there is updated.'],
  its_accounts: ['It updates by itself when it isn’t working, then its accounts show here.', `${RUN}, then its accounts show here.`],
  its_accounts_here: ['It updates by itself when it isn’t working, then its accounts show here.', 'Run the command for the update on that computer, then its accounts show here.'],
  your_accounts: ['It updates by itself when it isn’t working, then your accounts show here.', `${RUN}, then your accounts show here.`],
  hub_buttons: ['It updates itself when it is idle, then the buttons show here.', `${RUN}, then the buttons show here.`],
  asks_the_mac: ['It updates itself when it is idle, then it asks while the hub is on.', `${RUN}, then it asks while the hub is on.`],
  hub_today: ['It updates itself when it is idle, then today shows here.', `${RUN}, then today shows here.`],
  joins_hub: ['It updates itself when it is idle, then it joins automatically.', `${RUN}, then it joins automatically.`],
  next_version: ['It may need its next version, which it installs by itself.', 'It may need its next version. The computer’s page shows the command for it.'],
} as const satisfies Record<string, readonly [byItself: string, withCommand: string, notInTheList?: string]>

const needsCommand = ({ notTaken, updateCommand }: Known): boolean => notTaken?.why === 'needs_command' && !!updateCommand

export function howItUpdates(when: keyof typeof UPDATES, computer: Known | null | undefined): string {
  const [byItself, withCommand, notInTheList = byItself]: readonly [string, string, string?] = UPDATES[when]
  return computer === null ? notInTheList : computer && needsCommand(computer) ? withCommand : byItself
}

export function howTheyUpdate(computers: readonly Known[]): string {
  if (computers.length === 1 || !computers.some(needsCommand)) return howItUpdates('your_accounts', computers[0])
  return 'Each computer’s page says how it updates. After the update, your accounts show here.'
}
