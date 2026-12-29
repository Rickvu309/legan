const LEAD = /^\s*(?:(?:[-*•]|\d+[.)])(?:\s+|$))?(?:\[[ xX]?\](?:\s+|$))?\s*/

export const pastedLines = (text: string): string[] => text.split(/\r?\n/).map(line => line.replace(LEAD, '').trim()).filter(Boolean)
