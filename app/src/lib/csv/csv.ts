const RUNS_AS_FORMULA = /^\s*[=+\-@\t\r]/

export function csvCell(value: unknown): string {
  const text = String(value ?? '')
  const safe = RUNS_AS_FORMULA.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}

export function downloadText(content: string | readonly (readonly unknown[])[], type = 'text/csv'): string {
  const text = typeof content === 'string' ? content : content.map(row => row.map(csvCell).join(',')).join('\n')
  return type === 'text/csv' ? '\uFEFF' + text : text
}
