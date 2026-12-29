const ended = (text: string): string => /[.!?…]$/.test(text) ? text : `${text}.`

export function placeLine({ label, description }: { label: string; description?: string | undefined }): { label: string; description: string | null } {
  return description ? { label: ended(label), description: ended(description) } : { label, description: null }
}
