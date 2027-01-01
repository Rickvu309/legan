const DRAIN_MS = 500
const DRAIN_BYTES = 4 * 1024 * 1024

export function closeResponse(res, status, body = '') {
  const { req } = res
  res.writeHead(status, { connection: 'close', 'content-length': Buffer.byteLength(body) })
  if (req.complete || req.destroyed) return res.end(body)
  res.flushHeaders()
  if (body) res.write(body)
  let bytes = 0
  const timer = setTimeout(finish, DRAIN_MS)
  function finish() {
    clearTimeout(timer)
    req.off('data', discard).off('end', finish).off('close', finish)
    if (!req.complete) res.destroy()
    else if (!res.destroyed) res.end()
  }
  function discard(part) {
    if ((bytes += part.length) >= DRAIN_BYTES) finish()
  }
  req.on('data', discard).once('end', finish).once('close', finish)
  req.resume()
}
