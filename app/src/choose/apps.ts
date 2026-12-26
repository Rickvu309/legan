import type { SigninIcon } from '../design-system/signin.ts'
import { otherAddress, productOf } from '../lib/places/places.ts'
import { PRODUCTS } from './products.ts'

export type AppLink<IconName extends string = string> = { id: string; name: string; icon: IconName; text: string; stage: string; minor: boolean; shortcut?: boolean; href: (slug: string) => string }

const SETTINGS = '/settings'

const addressOf = (page: string, slug: string, path = ''): string => `${otherAddress(page) ?? ''}/${slug}${path}`

export const APPS: readonly AppLink<SigninIcon>[] = PRODUCTS.map(({ key, name, icon, line, home, stage, minor }) => ({
  id: key, name, icon, stage, minor,
  text: key === 'task' ? 'Plan projects, assign tasks and create docs and slides.' : line,
  href: slug => addressOf(home || SETTINGS, slug, home),
}))

export const factorySettings = (slug: string): string => addressOf(SETTINGS, slug, '/settings/factory')

function inOffice(path: string, text: string): AppLink[] {
  const product = productOf(path)
  if (!product || product.open) return []
  return [{
    id: product.key, name: product.name, icon: product.key, text, stage: 'Beta', minor: true, shortcut: true,
    href: slug => addressOf(SETTINGS, slug, product.home),
  }]
}

export const CHOICES = [
  ...APPS,
  ...inOffice('/router', 'Connect computers and AI accounts to run tasks.'),
  ...inOffice('/bot', 'Ask questions or assign work by chat, email or Telegram.'),
]
