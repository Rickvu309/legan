import { fileNote, formatSize } from './files.ts'

type NoteInput = NonNullable<Parameters<typeof fileNote>[0]>

export function fileSubtitle(file: NoteInput & { size?: unknown }, { used = false }: { used?: boolean } = {}): string {
  const note = fileNote(file)
  return [file.closed ? null : formatSize(file.size), note?.text ?? (used ? 'used by Legan' : null)].filter(Boolean).join(', ')
}
