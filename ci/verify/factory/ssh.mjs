import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

const [service, path] = (/^(git-upload-pack|git-receive-pack) '?([^']+)'?$/.exec(process.argv.at(-1) ?? '') ?? []).slice(1)
if (!service) {
  console.error(`stand-in ssh: only Git over ssh works here, not "${process.argv.slice(2).join(' ')}"`)
  process.exit(255)
}
const repository = `${path.replace(/^\//, '').replace(/\.git$/, '')}.git`
process.exit(spawnSync('git', [service.slice(4), join(process.env.STAND_IN_REMOTES, repository)], { stdio: 'inherit' }).status ?? 255)
