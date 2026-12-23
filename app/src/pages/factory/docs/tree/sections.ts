import type { Blueprint, Requirement } from '../../../../../../shared/index.ts'
import { blueprintSection, requirementSection } from '../../kit/fields.ts'
import type { DocKind } from '../../kit/spec.ts'
import type { Placed } from './place.ts'

export type SectionWords = { id: string; label: string; add: string; empty: string; hint: string }

export const SECTIONS: Record<DocKind, readonly SectionWords[]> = {
  requirement: [
    { id: 'overview', label: 'Overview', add: 'Add an overview', empty: 'No overview yet', hint: 'Why you are building this, who it is for and what good looks like.' },
    { id: 'features', label: 'Features', add: 'Add a feature', empty: 'No features yet', hint: 'One thing people can do, and how you will know it works.' },
  ],
  blueprint: [
    { id: 'containers', label: 'Containers', add: 'Add a container', empty: 'No containers yet', hint: 'What runs on its own: an app, a service, a database.' },
    { id: 'components', label: 'Components', add: 'Add a component', empty: 'No components yet', hint: 'A part inside a container that several features use.' },
    { id: 'features', label: 'Features', add: 'Add a feature', empty: 'No features yet', hint: 'How one feature will be built.' },
  ],
}

export const COLLECTION = { requirement: 'requirements', blueprint: 'blueprints' } as const

export type Spec = Placed & { title: string; project: string }

export const placed = (kind: DocKind, records: readonly (Requirement | Blueprint)[]): Spec[] => records.map(({ id, key, title, project, parent = null, order, archivedAt = null, ...rest }) => ({
  id, key, title, project, parent, archivedAt, ...(order !== undefined && { order }),
  section: kind === 'requirement' ? requirementSection(rest as Requirement) : blueprintSection(rest as Blueprint),
}))
