import { controlGet } from './core/signed.mjs'

export const summary = "show what the bot sent on a run's Telegram stand-in, and the stand-in Telegram user"

const USAGE = `Usage: node ci/verify.mjs telegram <run>

It reads the run's Telegram stand-in: the bot name, the Telegram user id and each message the bot sent, cut at 200 characters.`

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
    io.out(JSON.stringify(await controlGet(runId, '/telegram'), null, 2))
    return 0
  } catch (error) {
    io.err(error.message)
    return 2
  }
}
