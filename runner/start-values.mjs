import { isDeepStrictEqual } from 'node:util'
import { givenTools } from './tools.mjs'

const nameOf = signIn => signIn && [signIn.method, signIn.fingerprint, signIn.mark].map(value => value ?? null)

export const START_VALUES = {
  agent: { of: run => run.agent },
  chat: { of: run => !!run.chat, args: ['chat'] },
  closed: { of: run => !!run.closed, args: ['closed'] },
  web: { of: run => !!run.web, args: ['web'] },
  tools: { of: (run, here) => givenTools(run, here.server), args: ['tools'] },
  grants: { of: (_run, here) => here.grants, args: ['grants'] },
  source: { of: run => run.source ?? null, args: ['source'] },
  hub: { of: run => run.hub?.join ?? null, args: ['source'] },
  account: { of: run => run.hub?.account ?? null, args: ['source'] },
  model: { of: (run, here) => run.model ?? here.usualModel, args: ['model'] },
  conversation: { of: run => run.resumeSessionId ?? null, args: ['sessionId'] },
  turns: { of: (_run, here) => here.turns },
  copy: { of: run => run.ask ?? null, args: ['fork', 'newSession'] },
  folder: { of: run => run.folder },
  program: { of: (_run, here) => here.program },
  version: { of: (_run, here) => here.version },
  mark: { of: run => nameOf(run.signIn) },
  signedIn: { of: (_run, here) => nameOf(here.signedIn) },
  limited: { of: (_run, here) => !!here.limited },
  runner: { of: (_run, here) => here.runner },
}

export const startValues = (run, here) => Object.fromEntries(Object.entries(START_VALUES).map(([name, { of }]) => [name, of(run, here)]))

export const otherValue = (before, now) => Object.keys(START_VALUES).find(name => before[name] === undefined || !isDeepStrictEqual(before[name], now[name])) ?? null
