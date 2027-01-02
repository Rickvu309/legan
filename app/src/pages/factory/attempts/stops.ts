import type { WorkAttempt } from '../../../../../shared/index.ts'

const BY_THE_SERVER: ReadonlySet<string> = new Set(['factory_access_lost', 'factory_off', 'build_not_open'])

export const stoppedByServer = ({ reason }: Pick<WorkAttempt, 'reason'>): boolean => !!reason && BY_THE_SERVER.has(reason)
