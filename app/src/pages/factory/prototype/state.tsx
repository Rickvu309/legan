import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import type { Blueprint, Requirement, WorkOrder } from '../../../../../shared/index.ts'
import { SCENES, type Scene, type World } from './world.ts'

type Change = (world: World) => World

type Store = {
  world: World
  change: (fn: Change) => void
  edit: (kind: 'requirements' | 'blueprints' | 'orders', id: string, fields: Partial<Requirement & Blueprint & WorkOrder>) => void
}

const Context = createContext<Store | null>(null)

export function WorldProvider({ scene, children }: { scene: Scene; children: ReactNode }) {
  const [world, setWorld] = useState<World>(() => SCENES[scene]())
  const store = useMemo<Store>(() => {
    const change = (fn: Change) => setWorld(fn)
    return {
      world, change,
      edit: (kind, id, fields) => {
        change(w => ({
          ...w, save: w.save === 'refused' ? 'refused' : 'saving',
          [kind]: w[kind].map(r => r.id === id ? { ...r, ...fields, ...('revisionMark' in r && r.revision ? { revisionMark: 'changed' } : {}) } : r),
        }))
        setTimeout(() => change(w => w.save === 'saving' ? { ...w, save: 'saved' } : w), 700)
        setTimeout(() => change(w => w.save === 'saved' ? { ...w, save: 'idle' } : w), 2700)
      },
    }
  }, [world])
  return <Context.Provider value={store}>{children}</Context.Provider>
}

export function useWorld(): Store {
  const store = useContext(Context)
  if (!store) throw new Error('This prototype part needs a WorldProvider')
  return store
}

export const edited = (r: { revisionMark: string | null }) => r.revisionMark === 'changed'
export const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
export const time = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })
