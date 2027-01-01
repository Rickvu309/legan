import type { Computer } from '../../../../shared/index.ts'

const COMMAND = 'The computer’s page in Legan shows the command for the update.'
const RUN = `${COMMAND} Run it on that computer`

const UPDATES = {
  idle: ['It updates itself when it is idle.', COMMAND],
  idle_or_there: ['It updates itself when it is idle, or you can update it there.', COMMAND],
  idle_retry: ['It updates itself when it is idle, so try again later.', `${RUN}, then try again.`],
  idle_then_retry: ['It updates itself when it is idle, then try again.', `${RUN}, then try again.`],
  idle_begins: ['It updates itself when it is idle, and the work begins.', `${RUN}, and the work begins.`],
  idle_or_there_begins: ['It updates itself when it is idle, or you can update it there, and the work begins.', `${RUN}, and the work begins.`],
  no_work: ['It updates by itself when no Legan work runs on it. Its page says if you can update it now.', COMMAND],
  not_working: ['It updates itself when it isn’t working.', COMMAND],
  online: ['It updates itself when it’s online and not working.', COMMAND],
  order_again: ['Update it there, or wait until it has updated itself, then run the work order again.', `${RUN}, then run the work order again.`],
} as const satisfies Record<string, readonly [byItself: string, withCommand: string]>

export const needsCommand = ({ notTaken, updateCommand }: Partial<Pick<Computer, 'notTaken' | 'updateCommand'>>): boolean => notTaken?.why === 'needs_command' && !!updateCommand

export const howItUpdates = (when: keyof typeof UPDATES, command: boolean): string => UPDATES[when][command ? 1 : 0]

export const untilUpdated = (computer: string, command: boolean): string =>
  command ? `Legan on ${computer} is updated. The computer’s page in Legan shows the command for it` : `Legan on ${computer} has updated itself. It does that when it is idle`
