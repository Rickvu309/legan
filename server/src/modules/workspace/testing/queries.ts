export const queriesDocumentsAndIssues = (sql: string): boolean => sql.includes('workspace_records') && sql.includes('documents') && sql.includes('issues')
