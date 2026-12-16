export function isSurfaceClick({ currentTarget, target, defaultPrevented }) {
  return !defaultPrevented && currentTarget.contains(target)
    && !target.closest('a, button, input, select, textarea, [contenteditable=true], [role=button], [role=link], [role=checkbox]')
}
