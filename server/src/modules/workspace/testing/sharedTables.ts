import { readFileSync } from 'node:fs'

type Data = Record<string, unknown>
export type DocumentRow = [name: string, doc: Data, role: 'Owner' | 'Admin' | 'Member' | 'Guest', expected: string | null]
export type DeleteCase = { name: string; shared?: true; serverOnly?: true; delete: { collection: string; id: string }; rows: Record<string, Record<string, Data>>; gone: string[]; changed: Record<string, Data>; bin?: Data }
export type IssueRow = { issue: Data; read: boolean }

const PERSON = 'acct_00000000000000000000000002'

const table = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')

export const documentRowsFor = (person: string): DocumentRow[] => JSON.parse(table('documentAccess.json').replaceAll(PERSON, person)) as DocumentRow[]

export const issueRows = (): IssueRow[] => JSON.parse(table('privateIssues.json')) as IssueRow[]

export const deleteCases = (): DeleteCase[] => (JSON.parse(table('lifecycleRules.json')) as { cases: DeleteCase[] }).cases
