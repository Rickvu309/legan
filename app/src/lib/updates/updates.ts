import type { Computer } from '../../../../shared/index.ts'

type Known = Partial<Pick<Computer, 'notTaken' | 'updateCommand'>>

const COMMAND = 'The computer’s page shows the command for the update.'
const RUN = `${COMMAND} Run it on that computer`

const UPDATES = {
  compares: ['It updates itself when it is idle.', COMMAND, 'It can compare there once it is updated.'],
  no_work: ['It updates by itself when no Legan work runs on it. Its page says if you can update it now.', COMMAND, 'It works there once Legan on that computer is updated.'],
  ask_again: ['It updates itself when it is idle, so ask again later.', `${RUN}, then ask again.`, 'A new question can read it once Legan there is updated.'],
  its_accounts: ['It updates by itself when it isn’t working, then its accounts show here.', `${RUN}, then its accounts show here.`],
  your_accounts: ['It updates by itself when it isn’t working, then your accounts show here.', `${RUN}, then your accounts show here.`],
  next_version: ['It may need its next version, which it installs by itself.', 'It may need its next version. The computer’s page shows the command for it.'],
} as const satisfies Record<string, readonly [byItself: string, withCommand: string, notInTheList?: string]>

const needsCommand = ({ notTaken, updateCommand }: Known): boolean => notTaken?.why === 'needs_command' && !!updateCommand

export function howItUpdates(when: keyof typeof UPDATES, computer: Known | null | undefined): string {
  const [byItself, withCommand, notInTheList = byItself]: readonly [string, string, string?] = UPDATES[when]
  return computer === null ? notInTheList : computer && needsCommand(computer) ? withCommand : byItself
}

export function howTheyUpdate(computers: readonly Known[]): string {
  const waiting = computers.filter(needsCommand).length
  if (!waiting || computers.length === 1) return howItUpdates('your_accounts', computers[0])
  return waiting === computers.length
    ? 'Each computer’s page shows the command for its update. Run it on that computer, then your accounts show here.'
    : 'They update by themselves when they aren’t working. If a computer’s page shows a command, run it on that computer. Then your accounts show here.'
}
