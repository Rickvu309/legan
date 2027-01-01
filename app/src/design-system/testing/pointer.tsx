import { useLayoutEffect, type ReactNode } from 'react'
import type { Decorator } from '@storybook/react-vite'

type Held = CSSRule & { media?: MediaList; cssRules?: CSSRuleList }

const ALWAYS = '(min-width: 0px)'
const NEVER = '(max-width: 0px)'
const simulate = (media: string, touch: boolean): string => media
  .replace(/\((?:hover: none|pointer: coarse)\)/g, touch ? ALWAYS : NEVER)
  .replace(/\((?:hover: hover|pointer: fine)\)/g, touch ? NEVER : ALWAYS)

function Pointer({ children, touch }: { children: ReactNode; touch: boolean }) {
  useLayoutEffect(() => {
    const was = new Map<MediaList, string>()
    const turn = (rules: Iterable<Held>) => {
      for (const { media, cssRules } of rules) {
        if (media && simulate(media.mediaText, touch) !== media.mediaText) {
          was.set(media, media.mediaText)
          media.mediaText = simulate(media.mediaText, touch)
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
    if (touch) document.documentElement.dataset['touchScreen'] = ''
    apply()
    return () => {
      added.disconnect()
      document.removeEventListener('load', apply, true)
      if (touch) delete document.documentElement.dataset['touchScreen']
      for (const [media, text] of was) media.mediaText = text
    }
  }, [touch])
  return children
}

export const touchScreen: Decorator = Story => <Pointer touch><Story /></Pointer>
export const desktopPointer: Decorator = Story => <Pointer touch={false}><Story /></Pointer>
