import { officeOpen } from '../../lib/available.ts'
import { productOf } from '../../lib/places/places.ts'
import { useStore } from '../../lib/store.ts'

const OFFICE = { to: '/workspace', name: productOf('/workspace')!.name, where: 'Office or Factory' }
const FACTORY = { to: '/factory', name: productOf('/factory')!.name, where: 'Factory' }

export const useWorkPlace = (): typeof OFFICE => useStore(officeOpen) ? OFFICE : FACTORY
