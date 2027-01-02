export const NO_CASES = 'The steps and the expected results of test cases are never given here, because this agent may also write the work order that they check.'

export const leftOut = (what: string): string => `Left out: ${what}. It may tell the steps of a test case. ${NO_CASES}`
