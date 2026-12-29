export function decodePart(value) {
  try {
    const decoded = decodeURIComponent(value)
    return decoded.includes('\0') ? null : decoded
  } catch {
    return null
  }
}

export function pageRequest(serve) {
  return (req, res) => {
    const url = URL.parse(req.url, 'http://localhost')
    const path = url && decodePart(url.pathname)
    if (path === null) {
      res.writeHead(400)
      return res.end()
    }
    return serve(path, res, req)
  }
}
