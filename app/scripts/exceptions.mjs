const DATE = /^\d{4}-\d{2}-\d{2}$/
const AGENT_APPROVER = /^(?:agent|ai|bot|assistant|claude|codex|gemini|llm|copilot|gpt)$/i
export const MAX_WINDOW_DAYS = 92

export function addDays(isoDate, days) {
  const [y, m, d] = isoDate.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return dt.toISOString().slice(0, 10)
}

export function isRealDate(isoDate) {
  if (!DATE.test(isoDate)) return false
  const [y, m, d] = isoDate.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === isoDate
}

export function validateExceptions(entries, { today, required, file, knownRules = null, used = null, only = [], strict = false }) {
  const findings = []
  const maxDate = addDays(today, MAX_WINDOW_DAYS)
  entries.forEach((e, i) => {
    const label = e.rule && e.file ? `${e.rule} in ${e.file}` : e.check && e.match ? `${e.check} (${e.match})` : `#${i + 1}`
    const missing = required.filter(k => !e[k])
    if (missing.length) {
      findings.push({ rule: 'harness/exception-registry', severity: 'error', file, line: 0, message: `exception #${i + 1} is missing ${missing.join(', ')}` })
      return
    }
    if (!isRealDate(e.expires)) {
      findings.push({ rule: 'harness/exception-registry', severity: 'error', file, line: 0, message: `exception #${i + 1} expires "${e.expires}"; use a valid YYYY-MM-DD date` })
      return
    }
    if (e.expires < today) {
      findings.push({ rule: 'harness/exception-registry', severity: 'error', file, line: 0, message: `exception for ${label} expired on ${e.expires}; fix the code or renew it with a new approval` })
      return
    }
    if (e.expires > maxDate) {
      findings.push({ rule: 'harness/exception-registry', severity: 'error', file, line: 0, message: `exception for ${label} expires ${e.expires}, more than ${MAX_WINDOW_DAYS} days ahead (max ${maxDate})` })
      return
    }
    if (AGENT_APPROVER.test(String(e.approvedBy).trim())) {
      findings.push({ rule: 'harness/exception-registry', severity: 'error', file, line: 0, message: `exception for ${label} has approvedBy "${e.approvedBy}"; name the human approver` })
      return
    }
    if (knownRules && !knownRules.has(e.rule)) {
      findings.push({ rule: 'harness/exception-registry', severity: 'error', file, line: 0, message: `exception #${i + 1} names unknown rule ${e.rule}` })
      return
    }
    if (used && !used.has(i) && (!only.length || only.includes(e.rule))) {
      findings.push({ rule: 'harness/exception-registry', severity: strict ? 'error' : 'warning', file, line: 0, message: `exception for ${label} matches nothing; remove it` })
    }
  })
  return findings
}
