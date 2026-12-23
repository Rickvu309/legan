import type { SigninIcon } from '../design-system/signin.ts'
import { otherAddress } from '../lib/places/places.ts'

export type AppLink<IconName extends string = string> = { id: string; name: string; icon: IconName; text: string; href: (slug: string) => string }

const addressOf = (page: string, slug: string, path = ''): string => `${otherAddress(page) ?? ''}/${slug}${path}`

export const APPS: readonly AppLink<SigninIcon>[] = [
  { id: 'task', name: 'Task', icon: 'checkCircle', text: 'Track issues, projects and documents.', href: slug => addressOf('/issues', slug) },
  { id: 'factory', name: 'Factory', icon: 'project', text: 'Turn requirements into code with agents.', href: slug => addressOf('/factory', slug, '/factory') },
]

export const factorySettings = (slug: string): string => addressOf('/settings', slug, '/settings/factory')
