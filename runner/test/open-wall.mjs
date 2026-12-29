export const through = async ({ file, args, env, folder }) => ({ start: { file, args, cwd: folder, env }, trouble: () => null, close() {} })
