export const data = () => fresh()

export function fresh() {
  return { issueFiles: {}, issueDrafts: {}, composerDrafts: {} }
}
