import type { Block, Project } from '../../../../../shared/index.ts'

export const describedIn = ({ description, descriptionBody }: Pick<Project, 'description' | 'descriptionBody'>): Block[] =>
  descriptionBody?.length ? descriptionBody as Block[] : (description ?? '').split('\n').flatMap((text, n) => (text.trim() ? [{ id: `line-${n + 1}`, type: 'p', text }] : []))
