export const fileTitle = title => (title || 'Untitled').replace(/[\\/:*?"<>|]/g, '-').slice(0, 120)

export function saveFile(blob, name) {
  const url = URL.createObjectURL(blob)
  const link = Object.assign(document.createElement('a'), { href: url, download: name })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
