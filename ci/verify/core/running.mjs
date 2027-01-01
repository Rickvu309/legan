export function createRunning() {
  const requests = new Map()
  const left = new Set()
  let open = null
  return {
    sent: (id, loader, at) => { if (!left.has(loader)) requests.set(id, { loader, at }) },
    ended: id => requests.delete(id),
    opened(loader) {
      if (open) left.add(open)
      open = loader
      left.delete(loader)
      for (const [id, one] of requests) {
        if (one.loader === loader) continue
        if (one.loader) left.add(one.loader)
        requests.delete(id)
      }
    },
    isBusy: (at, longest) => [...requests.values()].some(one => at - one.at < longest),
  }
}
