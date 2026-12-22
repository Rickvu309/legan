import { navigate } from '../../lib/router.ts'

const WAIT_MS = 5000

export function fillFields(id: string): void {
  navigate(`/document/${id}?view=reading&fill=1`)
  const until = performance.now() + WAIT_MS
  requestAnimationFrame(function find() {
    const fields = [...document.querySelectorAll<HTMLTextAreaElement>('textarea[required]')].filter(field => field.id.startsWith(`tf-${id}-`))
    const empty = fields.find(field => !field.value.trim())
    if (empty) empty.focus()
    else if (!fields.length && performance.now() < until) requestAnimationFrame(find)
  })
}
