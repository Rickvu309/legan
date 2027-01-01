import type { SigninIcon } from '../design-system/signin.ts'
import { otherAddress } from '../lib/places/places.ts'
import { PRODUCTS, SHORTCUTS } from './products.ts'

export type AppLink<IconName extends string = string> = { id: string; name: string; icon: IconName; text: string; stage: string; minor: boolean; href: (slug: string) => string }

type Drawn = 'router' | 'bot'

const SETTINGS = '/settings'

const addressOf = (page: string, slug: string, path = ''): string => `${otherAddress(page) ?? ''}/${slug}${path}`

export const APPS: readonly AppLink<SigninIcon | Drawn>[] = PRODUCTS.map(({ key, name, icon, line, home, stage, minor }) => ({
  id: key, name, icon, stage, minor, text: line,
  href: slug => addressOf(home || SETTINGS, slug, home),
}))

export const factorySettings = (slug: string): string => addressOf(SETTINGS, slug, '/settings/factory')

const IN_OFFICE: readonly AppLink[] = SHORTCUTS.map(({ key, name, line, home, stage, minor }) => ({
  id: key, name, icon: key, stage, minor, text: line,
  href: slug => addressOf(SETTINGS, slug, home),
}))

export const CHOICES = [...APPS, ...IN_OFFICE]
