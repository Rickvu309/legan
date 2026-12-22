import type { ComponentType } from 'react'
import type { FeatureSettings, Project } from '../../../../shared/index.ts'
import { remoteMode } from '../../lib/mode.ts'

export type FactoryTab = {
  id: 'requirements' | 'blueprints' | 'work-orders'
  label: string
  action: { label: string; run: (project: Project) => void }
  Body: ComponentType<{ project: Project }>
}

export const FACTORY_TABS: readonly FactoryTab[] = []

export const factoryOn = (state: { settings: { features?: FeatureSettings } }): boolean => !remoteMode() || state.settings.features?.factory?.enabled === true
