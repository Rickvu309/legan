import { baseIn, failureFrom, findBase, receiveCommit } from './code.mjs'
import { CODE_PATH } from './code-host.mjs'
import { connect } from './proxy.mjs'
import { askLegan } from './proxy-grant.mjs'
import { LIMITS, ProxyFailure, TIMES, createWire, cut, readJson, told } from './proxy-wire.mjs'
import { onTailnet, splitAddress, tailscaleAddress } from './tailscale.mjs'

const LONGEST_MS = 10 * 60_000

export async function getCommit({ api, code, repo, commit, tip, temp, signal, secrets = [], address = tailscaleAddress, allowed = onTailnet, times = TIMES, limits = LIMITS, longestMs = LONGEST_MS, gitMs }) {
  const late = AbortSignal.timeout(longestMs)
  const over = AbortSignal.any([signal, late].filter(Boolean))
  let wire = null
  let received = null
  const quit = () => wire?.destroy()
  over.addEventListener('abort', quit, { once: true })
  try {
    const own = await address()
    if (!own) throw new ProxyFailure('proxy_unreachable', 'Tailscale isn’t running on this computer, so it can’t reach the computer with the code.')
    const { proof, address: target, computer } = await askLegan(() => api.code.open({ grant: code.grant, address: own, repository: repo.key, commit }), over)
    const at = splitAddress(target)
    if (!at || !allowed(at.host)) throw new ProxyFailure('proxy_unreachable', `Legan has no Tailscale address for ${computer}.`)
    const { socket, head } = await connect({ at, own, proof, computer, grant: code.grant, signal: over, secrets, connectMs: times.connectMs, path: CODE_PATH })
    wire = createWire(socket, times)
    over.throwIfAborted()
    for await (const { type, payload } of wire.frames(head)) {
      if (type === 'settings' && !received) {
        const base = baseIn(payload, commit)
        await findBase(repo, base, tip, { signal: over, gitMs })
        received = await receiveCommit(repo, commit, base, { temp, limits, signal: over, gitMs })
      } else if (type === 'pack' && received && payload.length) await received.write(payload)
      else if (type === 'sent' && received) {
        await received.finish()
        return
      } else if (type === 'failed') throw told(readJson(payload), 'proxy_cut', 'The computer with the code couldn’t send it.', secrets)
      else throw cut('The computer with the code sent something out of order.')
    }
  } catch (error) {
    signal?.throwIfAborted()
    if (late.aborted) throw new ProxyFailure('timed_out', 'Getting the code from the other computer took too long.')
    throw failureFrom(error)
  } finally {
    over.removeEventListener('abort', quit)
    wire?.destroy()
    await received?.drop()
  }
}
