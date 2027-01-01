import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { toolEnv } from './run.mjs'

const KNOWN_HOST = readFileSync(join(import.meta.dirname, '../../../.railway/known_hosts'), 'utf8').trim()

function trustRailway(folder) {
  const file = join(folder, 'known_hosts')
  const known = existsSync(file) ? readFileSync(file, 'utf8') : ''
  if (!known.split('\n').includes(KNOWN_HOST)) appendFileSync(file, `${known && !known.endsWith('\n') ? '\n' : ''}${KNOWN_HOST}\n`, { mode: 0o600 })
}

function railway(env, query, variables) {
  const args = ['api', query, '--variables', JSON.stringify(variables)]
  return JSON.parse(execFileSync('railway', args, { encoding: 'utf8', env: toolEnv(env, 'railway') })).data
}

function revoke(api, env, id, name) {
  const remove = 'mutation($id:String!){sshPublicKeyDelete(id:$id)}'
  if (!api(env, remove, { id }).sshPublicKeyDelete) throw new Error('Remove the temporary Railway key ' + name)
}

export async function withReleaseKey(env, deploy, api = railway) {
  const folder = join(env.HOME, '.ssh')
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  trustRailway(folder)
  const key = join(folder, 'id_ed25519')
  const name = 'legan-release-' + env.GITHUB_RUN_ID + '-' + env.GITHUB_RUN_ATTEMPT
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', name, '-f', key], { env: toolEnv(env, 'ssh-keygen') })
  try {
    const publicKey = readFileSync(key + '.pub', 'utf8').trim()
    const create = 'mutation($input:SshPublicKeyCreateInput!){sshPublicKeyCreate(input:$input){id}}'
    const id = api(env, create, { input: { publicKey, name } }).sshPublicKeyCreate?.id
    if (!id) throw new Error('Railway did not register the temporary release key')
    try {
      return await deploy()
    } finally {
      revoke(api, env, id, name)
    }
  } finally {
    rmSync(key, { force: true })
    rmSync(key + '.pub', { force: true })
  }
}
