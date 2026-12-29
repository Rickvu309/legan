const UI_FIND = [
  'node cli list --for <intent>',
  'node cli show <Part> --props',
  'node cli recipe [name]',
  'node cli icons <query>',
]

const UI_PROVE = [
  'node cli audit --changed',
  'node ci/proof.mjs --ci --story <story id>',
  'node ci/dev.mjs remote stories --only <story id pattern>',
  'node ci/dev.mjs remote drive "sign-in" "go /<route>" "shot <name>"',
]

const APP_RULES = [
  'app/AGENTS.md#The bar',
  'app/AGENTS.md#Find a part before you build one',
  'app/src/README.md#Code map (shared, read but do not edit)',
  'app/src/README.md#Packs',
  'app/src/README.md#Rules and what enforces them',
  'app/AGENTS.md#Checking your work',
]

export const AREAS = [
  {
    name: 'design system',
    paths: ['app/src/design-system/'],
    ui: true,
    read: [...APP_RULES, 'app/src/design-system/README.md#Add a part', 'app/src/design-system/README.md#Verify'],
    find: UI_FIND,
    check: ['node --test <changed .test.mjs>', 'node ci/run.mjs quick', 'node ci/dev.mjs remote <lane>'],
    prove: UI_PROVE,
  },
  {
    name: 'app',
    paths: ['app/'],
    ui: true,
    read: [...APP_RULES, 'app/src/pages/README.md#Your area', 'app/src/pages/README.md#Routes (all areas link with these)', 'ci/AGENTS.md#Proving a change'],
    find: UI_FIND,
    check: ['node --test <changed .test.mjs>', 'node ci/run.mjs quick', 'node ci/dev.mjs remote <lane>'],
    prove: [...UI_PROVE, 'node ci/dev.mjs remote journey <name>'],
  },
  {
    name: 'server',
    paths: ['server/'],
    read: [
      'server/AGENTS.md#Run and test',
      'server/AGENTS.md#Layout',
      'server/AGENTS.md#Add to a module',
      'server/AGENTS.md#Test a module',
      'server/AGENTS.md#Module boundaries and the check behind each rule',
      'server/AGENTS.md#Other rules the checks enforce',
      'ci/AGENTS.md#Proving a change',
    ],
    find: ['npx ts-packwerk context server/src/modules/<name>', 'npx ts-packwerk door server/src/modules/<name>'],
    check: ["node --test 'src/modules/<name>/**/*.test.ts' (in server/)", 'node ci/run.mjs quick', 'node ci/dev.mjs remote <lane>'],
    prove: ['node ci/dev.mjs remote server <test file>', 'node ci/dev.mjs remote journey <name>', 'node ci/dev.mjs new migration <module> <name>'],
  },
  {
    name: 'ci',
    paths: ['ci/', '.github/'],
    read: ['ci/AGENTS.md#Landing a change', 'ci/AGENTS.md#Checks', 'ci/AGENTS.md#Boundaries'],
    find: [],
    check: ['node --test <changed .test.mjs>', 'node ci/run.mjs quick', 'node ci/dev.mjs remote <lane>'],
    prove: ['node ci/dev.mjs remote <lane>'],
  },
  {
    name: 'site',
    paths: ['site/'],
    read: ['site/README.md#What it serves', 'site/README.md#Build', 'site/README.md#Check', 'ci/AGENTS.md#Boundaries', 'ci/AGENTS.md#Proving a change'],
    find: [],
    check: ['node --test <changed .test.mjs>', 'node ci/run.mjs quick', 'node ci/dev.mjs remote <lane>'],
    prove: ['node ci/dev.mjs remote site', 'node ci/dev.mjs remote journey <name>'],
  },
  {
    name: 'runner',
    paths: ['runner/'],
    read: ['runner/README.md#Legan runner', 'ci/AGENTS.md#Proving a change'],
    find: [],
    check: ['bun run test (in runner/)', 'node ci/run.mjs quick', 'node ci/dev.mjs remote <lane>'],
    prove: ['node ci/dev.mjs remote runner', 'node ci/dev.mjs remote journey connect-computer'],
  },
  {
    name: 'cli',
    paths: ['cli/'],
    ui: true,
    read: ['cli/README.md#LeganDsCli'],
    find: UI_FIND,
    check: ['bun run --cwd cli test', 'node ci/run.mjs quick', 'node ci/dev.mjs remote <lane>'],
    prove: ['node ci/dev.mjs remote cli'],
  },
  {
    name: 'skills',
    paths: ['.agents/', '.claude/'],
    read: ['ci/AGENTS.md#Boundaries'],
    find: [],
    check: ['node --test .agents/skills/<skill>/bin/*.test.mjs', 'node ci/run.mjs quick'],
    prove: [],
  },
]

export const FIND = 'node ci/dev.mjs find "<anything>"'

export const LAND = [
  'node ci/dev.mjs body new',
  'node ci/dev.mjs body check',
  'node ci/dev.mjs land --no-wait',
  'node ci/dev.mjs land --follow (in the background)',
]

export function areaOf(path) {
  return AREAS.find(area => area.paths.some(prefix => path === prefix.slice(0, -1) || path.startsWith(prefix))) ?? null
}
