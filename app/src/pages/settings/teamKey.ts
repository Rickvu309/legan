import { slugText } from '../../lib/address.ts'

export const teamKey = (name: string): string => slugText(name).replace(/[^a-z]/g, '').slice(0, 3).toUpperCase()
