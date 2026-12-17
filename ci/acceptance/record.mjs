import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function createRecord({ dir, title, intro }) {
  const steps = []
  const file = join(dir, 'acceptance-record.md')
  const started = new Date()

  const cell = value => String(value).replace(/\|/g, '\\|').replace(/\n/g, ' ')
  const render = () => {
    const passed = steps.filter(s => s.result === 'pass').length
    const failed = steps.filter(s => s.result === 'fail').length
    const skipped = steps.filter(s => s.result === 'skip').length
    const lines = [
      `# ${title}`,
      '',
      ...intro,
      `- Started: ${started.toISOString()}`,
      `- Steps: ${passed} passed, ${failed} failed, ${skipped} skipped${steps.some(s => !s.result) ? ', one running' : ''}`,
      '',
      '| Step | Result | Seconds |',
      '| --- | --- | --- |',
      ...steps.map(s => `| ${cell(`${s.id}. ${s.title}`)} | ${s.result ?? 'running'} | ${s.seconds ?? ''} |`),
      '',
    ]
    for (const s of steps) {
      lines.push(`## ${s.id}. ${s.title}`, '', `Result: **${s.result ?? 'running'}**`, '')
      if (s.did.length) lines.push('What was done:', '', ...s.did.map(d => `- ${d}`), '')
      if (s.facts.length) lines.push('What came back:', '', '| | |', '| --- | --- |', ...s.facts.map(([k, v]) => `| ${cell(k)} | ${cell(v)} |`), '')
      if (s.checks.length) lines.push('Checks:', '', ...s.checks.map(c => `- ${c.ok ? 'pass' : 'FAIL'}: ${c.label}${c.detail ? ` (${c.detail})` : ''}`), '')
      if (s.error) lines.push(`Stopped by an error: ${s.error}`, '')
      if (s.skipped) lines.push(`Skipped: ${s.skipped}`, '')
    }
    writeFileSync(file, lines.join('\n'))
  }

  const results = new Map()

  async function step(id, title, options, body) {
    if (typeof options === 'function') [options, body] = [{}, options]
    const s = { id, title, did: [], facts: [], checks: [], result: null, seconds: null, error: null, skipped: null }
    steps.push(s)
    const blocked = (options.needs ?? []).filter(n => results.get(n) !== 'pass')
    if (options.skip || blocked.length) {
      s.result = 'skip'
      s.skipped = options.skip || `needs ${blocked.join(', ')}, which did not pass`
      results.set(id, 'skip')
      render()
      console.log(`skip  ${id} ${title}: ${s.skipped}`)
      return undefined
    }
    render()
    const t0 = performance.now()
    const ctx = {
      did: text => void s.did.push(text),
      fact: (key, value) => void s.facts.push([key, typeof value === 'string' ? value : JSON.stringify(value)]),
      check: (label, ok, detail) => {
        s.checks.push({ label, ok: Boolean(ok), detail: detail === undefined ? '' : typeof detail === 'string' ? detail : JSON.stringify(detail) })
        render()
        return Boolean(ok)
      },
    }
    let value
    try {
      value = await body(ctx)
    } catch (error) {
      s.error = error instanceof Error ? error.message : String(error)
    }
    s.seconds = ((performance.now() - t0) / 1000).toFixed(1)
    s.result = !s.error && s.checks.every(c => c.ok) ? 'pass' : 'fail'
    results.set(id, s.result)
    render()
    console.log(`${s.result.padEnd(5)} ${id} ${title} (${s.seconds}s)${s.error ? `: ${s.error}` : ''}${s.checks.filter(c => !c.ok).map(c => `\n        failed check: ${c.label}`).join('')}`)
    return value
  }

  return { step, file, render, failed: () => steps.filter(s => s.result === 'fail').map(s => s.id), steps }
}
