import type { CheckTry, Computer } from '../../../../../shared/index.ts'
import { leganCommand } from '../../../lib/agent/fixes.ts'

export type InstallAdvice = { text: string; command?: string }

const SAMPLE = 'npm ci'
const CANNOT_RUN: readonly (number | null)[] = [126, 127]

export function installAdvice({ exitCode, command }: { exitCode: number | null; command: string | null }, { name, os }: { name: string; os?: string }, again: string): InstallAdvice {
  if (!CANNOT_RUN.includes(exitCode)) return { text: `Fix the cause in the repository and push the change, or correct the install command on ${name}. Then ${again}.` }
  return {
    text: `${name} couldn’t find or run a command that the install needs. Set another install command in the repository’s folder there, or fix the repository and push the change. Then ${again}.`,
    ...(command?.trim() !== SAMPLE && { command: leganCommand(`repo add . --install "${SAMPLE}"`, os) }),
  }
}

export const triedInstall = ({ state, install }: Pick<CheckTry, 'state' | 'install'>, computer: Pick<Computer, 'name' | 'os'>): InstallAdvice | null =>
  state === 'done' && install && install.status !== 'passed' && install.status !== 'not_run' ? installAdvice(install, computer, 'try again') : null
