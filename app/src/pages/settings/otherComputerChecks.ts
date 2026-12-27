import type { ConnectionCheck, OtherComputer } from '../../../../shared/index.ts'

type Checked = Pick<OtherComputer, 'connection'>

export const failsNow = (check: ConnectionCheck | null | undefined): boolean => check?.state === 'fails' && check.newest

export const isProved = ({ connection }: Checked): boolean => failsNow(connection?.check) || (connection?.check?.state === 'reachable' && connection.check.newest)

export const allProved = (lines: readonly Checked[] | undefined): boolean => !!lines?.length && lines.every(isProved)
