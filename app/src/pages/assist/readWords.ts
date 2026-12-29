import type { RunRead, SessionRun } from '../../../../shared/index.ts'

const nameOf = (key: string): string => key.replace(/^github\.com\//, '')

const WHY: Record<NonNullable<RunRead['reason']>, (name: string, on: string, page: string) => string> = {
  no_computer: (name, _on, page) => `None of your computers has ${name}. Add it on one in ${page}, then ask again.`,
  signed_out: (name, on) => `${name} is on ${on}, where Claude Code needs a sign-in. Sign in there, then ask again.`,
  offline: (name, on) => `${name} is on ${on}, which is offline. Wake it up, then ask again.`,
  paused: (name, on, page) => `${name} is on ${on}, which is paused. Resume it in ${page}, then ask again.`,
  computer_not_ready: (name, on, page) => `${name} is on ${on}, which isn’t ready. See what to fix in ${page}, then ask again.`,
  elsewhere: (name, on) => `${name} is on ${on}, and this chat runs on another computer. Start a new chat there to read it.`,
  old_runner: name => `Legan on this computer is too old to read ${name}. It updates itself when it is idle, so ask again later.`,
  too_large: name => `${name} is too large to read in a chat. Choose a smaller repository in the project’s settings.`,
  not_ready: name => `This computer couldn’t read ${name}. Check that git fetch works in its folder there, then ask again.`,
  failed: name => `The copy of ${name} failed. Ask again. If it fails again, make a full clone of it on that computer.`,
}

const ANSWERED = new Set<string | undefined>(['done', 'waiting_input'])

export function readLine(run: Pick<SessionRun, 'read' | 'state'> | null | undefined, inFactory = false): string | null {
  const read = run?.read
  if (!read || !ANSWERED.has(run.state)) return null
  const name = nameOf(read.repository)
  if (read.reason) return ['Answered without the code.', WHY[read.reason]?.(name, read.computer ? `“${read.computer}”` : 'another computer', inFactory ? 'Settings, Computers' : 'Router')].filter(Boolean).join(' ')
  if (!read.commit) return null
  const from = `Could read ${name} at ${read.commit.slice(0, 7)}.`
  if (!read.leftOut) return from
  return `${from} ${read.leftOut === 1 ? '1 file that may hold a key or password was left out.' : `${read.leftOut} files that may hold keys or passwords were left out.`}`
}
