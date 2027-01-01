import { useLayoutEffect, type ReactNode } from 'react'
import type { Decorator } from '@storybook/react-vite'

type Held = CSSRule & { media?: MediaList; cssRules?: CSSRuleList }

const ALWAYS = '(min-width: 0px)'
const NEVER = '(max-width: 0px)'
const onTouch = (media: string): string => media
  .replace(/\((?:hover: none|pointer: coarse)\)/g, ALWAYS)
  .replace(/\((?:hover: hover|pointer: fine)\)/g, NEVER)

function TouchScreen({ children }: { children: ReactNode }) {
  useLayoutEffect(() => {
    const was = new Map<MediaList, string>()
    const turn = (rules: Iterable<Held>) => {
      for (const { media, cssRules } of rules) {
        if (media && onTouch(media.mediaText) !== media.mediaText) {
          was.set(media, media.mediaText)
          media.mediaText = onTouch(media.mediaText)
        }
        if (cssRules) turn(cssRules)
      }
    }
    const apply = () => {
      for (const sheet of document.styleSheets) {
        try { turn(sheet.cssRules) } catch { continue }
      }
    }
    const added = new MutationObserver(apply)
    added.observe(document.head, { childList: true, subtree: true })
    document.addEventListener('load', apply, true)
    document.documentElement.dataset['touchScreen'] = ''
    apply()
    return () => {
      added.disconnect()
      document.removeEventListener('load', apply, true)
      delete document.documentElement.dataset['touchScreen']
      for (const [media, text] of was) media.mediaText = text
    }
  }, [])
  return children
}

export const touchScreen: Decorator = Story => <TouchScreen><Story /></TouchScreen>
