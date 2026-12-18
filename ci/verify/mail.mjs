import { controlGet } from './core/signed.mjs'

export const summary = "list the mail a run's server sent through the mail stand-in: time, address, subject"

const USAGE = `Usage: node ci/verify.mjs mail <run>

It reads the run's mail capture. It prints no message bodies, so no sign-in code.`

export async function run(argv, io) {
  const [runId] = argv
  if (runId === '--help') {
    io.out(USAGE)
    return 0
  }
  if (!runId || argv.length > 1) {
    io.err(USAGE)
    return 2
  }
  try {
    io.out(JSON.stringify(await controlGet(runId, '/mail'), null, 2))
    return 0
  } catch (error) {
    io.err(error.message)
    return 2
  }
}
