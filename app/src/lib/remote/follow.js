const MAX_BACKOFF = 30_000

export function followRun({ api, runId, onEvents = () => {}, sleep, onError = () => {} }) {
  const wait = sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)))
  const events = []
  let have = 0
  let wanted = 0
  let fetching = false
  let stopped = false
  let held = false
  let failures = 0

  function take(page) {
    let added = false
    for (const event of page) {
      if (typeof event?.seq !== 'number' || event.seq <= have) continue
      events.push(event)
      have = event.seq
      added = true
    }
    return added
  }

  async function pull() {
    if (fetching || stopped || held) return
    fetching = true
    try {
      while (!stopped && !held && have < wanted) {
        let page
        try {
          page = await api.runs.events(runId, have)
        } catch (error) {
          if (error?.status === 401 || error?.status === 404) {
            onError(error)
            stopped = error.status === 401
            return
          }
          onError(error)
          await wait(Math.min(MAX_BACKOFF, 500 * 2 ** failures++))
          continue
        }
        failures = 0
        const sorted = [...(page.events ?? [])].sort((a, b) => a.seq - b.seq)
        const added = take(sorted)
        if (typeof page.lastSeq === 'number' && page.lastSeq > wanted) wanted = page.lastSeq
        if (!added) break
        if (!stopped && !held) onEvents([...events])
      }
    } finally {
      fetching = false
    }
  }

  return {
    update(record) {
      if (stopped || !record) return
      const last = Number(record.events) || 0
      if (last <= wanted && have >= wanted) return
      if (last > wanted) wanted = last
      void pull()
    },
    hold() {
      held = true
    },
    resume() {
      if (!held) return
      held = false
      if (events.length) onEvents([...events])
      void pull()
    },
    events: () => [...events],
    get lastSeq() {
      return have
    },
    stop() {
      stopped = true
    },
    idle: async () => {
      while (fetching) await new Promise(resolve => setTimeout(resolve, 5))
    },
  }
}
