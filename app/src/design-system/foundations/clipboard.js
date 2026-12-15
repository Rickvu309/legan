// Clipboard access can be unavailable in an embedded story or a local HTML export.
export async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch { /* Try the browser's synchronous copy command. */ }
  }
  const selection = window.getSelection()
  const saved = selection?.rangeCount ? selection.getRangeAt(0) : null
  if (!selection || !document.execCommand) return false
  const node = document.createElement('span')
  node.style.cssText = 'position:fixed; left:-9999px; white-space:pre; user-select:text'
  node.textContent = text
  document.body.append(node)
  try {
    selection.selectAllChildren(node)
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    node.remove()
    selection.removeAllRanges()
    if (saved) selection.addRange(saved)
  }
}
