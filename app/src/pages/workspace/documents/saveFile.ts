export const fileTitle = (title: string | null | undefined) => (title || 'Untitled').replace(/[\\/:*?"<>|]/g, '-').slice(0, 120)

export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = Object.assign(document.createElement('a'), { href: url, download: name })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
