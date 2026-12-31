type Numbered = { id: string; members?: readonly string[] | undefined }

export const teamNumbers = (team: Numbered, issues: readonly { team?: string | null | undefined }[]): { members: number | null; issues: number | null } =>
  team.members ? { members: team.members.length, issues: issues.filter(issue => issue.team === team.id).length } : { members: null, issues: null }
