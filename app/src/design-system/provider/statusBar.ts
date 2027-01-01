export function paintStatusBar(): void {
  const color = getComputedStyle(document.documentElement).getPropertyValue('--panel').trim()
  if (color) document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"][data-follows-theme]').forEach(tag => { tag.content = color })
}
