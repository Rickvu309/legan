import type { SigninIcon } from '../design-system/signin.ts'
import { otherAddress } from '../lib/places/places.ts'
import { PRODUCTS } from './products.ts'

export type AppLink<IconName extends string = string> = { id: string; name: string; icon: IconName; text: string; stage: string; minor: boolean; href: (slug: string) => string }

const SETTINGS = '/settings'

const addressOf = (page: string, slug: string, path = ''): string => `${otherAddress(page) ?? ''}/${slug}${path}`

export const APPS: readonly AppLink<SigninIcon>[] = PRODUCTS.map(({ key, name, icon, line, home, stage, minor }) => ({ id: key, name, icon, text: line, stage, minor, href: slug => addressOf(home || SETTINGS, slug, home) }))

export const factorySettings = (slug: string): string => addressOf(SETTINGS, slug, '/settings/factory')
