import { once } from 'node:events'
import { join } from 'node:path'
import { nameTools } from '../grok-wall.mjs'

export async function through({ file, args, env, folder, home, tools }) {
  if (tools) {
    tools.server.listen(0, '127.0.0.1')
    await once(tools.server, 'listening')
    nameTools(join(home, 'config.toml'), tools.at(tools.server.address().port))
  }
  return { start: { file, args, cwd: folder, env }, trouble: () => null, close() {} }
}
export const stands = async () => null
