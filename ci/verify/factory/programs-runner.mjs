import { createApi } from '../../../runner/api.mjs'
import { VERSION } from '../../../runner/cli.mjs'
import { openGrokWall } from '../../../runner/grok-wall.mjs'
import { legan } from '../../../runner/home.mjs'
import { serviceOf } from '../../../runner/install/words-check.mjs'
import { createRunner } from '../../../runner/runner.mjs'

const { commands, grok, service } = JSON.parse(process.argv[2])
const log = line => console.log(line)
const home = legan()
const wall = given => openGrokWall({ ...given, file: grok, env: { ...given.env, ...serviceOf.grok(service) }, standIn: Number(new URL(service).port) })
const runner = createRunner({ home, api: createApi({ ...home.readConfig(), log }), commands, version: VERSION, log, wall })
process.once('SIGTERM', () => runner.close().finally(() => process.exit(0)))
await runner.run()
