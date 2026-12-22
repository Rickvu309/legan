import type { ComponentType } from 'react'
import type { Project } from '../../../../shared/index.ts'

export type FactoryTab = {
  id: 'requirements' | 'blueprints' | 'work-orders'
  label: string
  action: { label: string; run: (project: Project) => void }
  Body: ComponentType<{ project: Project }>
}

export const FACTORY_TABS: readonly FactoryTab[] = []
