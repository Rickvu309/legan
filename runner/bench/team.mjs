import { fork } from 'node:child_process'
import { once } from 'node:events'
import { resolve } from 'node:path'

const PROGRAM = resolve(import.meta.dirname, '..', '..', 'ci/verify/factory/team-bench.mjs')

export const TEAM_ROWS = [
  ['firstStart', 'call → first sub-agent started', 'ms'],
  ['lastStart', 'call → last sub-agent started', 'ms'],
  ['wakes', 'last sub-agent ended → next turn of the main chat', 'ms'],
]

export async function openTeam() {
  const child = fork(PROGRAM, { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
  const gone = once(child, 'exit').then(([code]) => { throw new Error(`The program with the server and the computers exited (${code}).`) })
  gone.catch(() => {})
  const answer = async () => (await Promise.race([once(child, 'message'), gone]))[0]
  await answer()
  return {
    async run(runnerDir) {
      child.send({ runnerDir })
      const result = await answer()
      if (result.error) throw new Error(result.error)
      return result
    },
    async close() {
      child.send({})
      await gone.catch(() => {})
    },
  }
}

export const teamOnce = ({ team, runnerDir }) => team.run(runnerDir)
