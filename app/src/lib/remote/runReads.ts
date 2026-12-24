export const RUN_READS: Readonly<Record<string, readonly string[]>> = {
  documents: ['title', 'kind', 'body', 'design', 'slides', 'issue', 'project', 'template', 'fields', 'guidelines', 'outside'],
  issues: ['title', 'description', 'project', 'document', 'importedPrivate'],
  projects: ['name', 'client', 'description', 'files'],
  documentTemplates: ['name', 'standard', 'summary', 'fields', 'guidelines', 'blocks'],
  documentGuidelines: ['name', 'text'],
}
