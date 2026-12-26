const WATCH = new URL('../../../../runner/test/only-made-up.cjs', import.meta.url).pathname

export const ENDS_WITH_TEST: { NODE_OPTIONS: string; LEGAN_TEST_PROCESS: string } = { NODE_OPTIONS: `--require=${JSON.stringify(WATCH)}`, LEGAN_TEST_PROCESS: String(process.pid) }
