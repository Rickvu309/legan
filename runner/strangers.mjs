export function strangers({ oneUser }) {
  const own = process.getuid?.()
  const proved = new Map()
  let asked = []
  let waiting = []
  const ownOnly = oneUser && own !== 0 && own === process.geteuid?.()

  const holds = one => proved.get(one.pid) === one.start

  function strange({ program, at, ours }) {
    if (holds(program) || (ownOnly && program.user !== own)) return true
    const parent = at.get(program.parent)
    return program.parent > 1 && !!parent && !ours.has(parent.pid) && parent.at <= program.at && holds(parent)
  }

  return {
    get waiting() { return waiting.length > 0 },
    settle(all) {
      const at = new Map((all ?? []).filter(program => !program.dead).map(program => [program.pid, program]))
      if (all) for (const [pid, start] of proved) if (at.get(pid)?.start !== start) proved.delete(pid)
      for (const { pid, start } of asked) if (at.get(pid)?.start === start) proved.set(pid, start)
      const open = waiting
      asked = []
      waiting = []
      return all ? open.every(strange) : !open.length
    },
    heard({ all, ours, unreached, isGone }) {
      const at = new Map(all.map(program => [program.pid, program]))
      const gone = new Set(unreached.filter(program => isGone(program.pid)))
      asked = unreached.filter(program => !gone.has(program))
      waiting = [...gone].map(program => ({ program, at, ours })).filter(program => !strange(program))
    },
  }
}
