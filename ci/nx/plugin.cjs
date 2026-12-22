const { readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const REGISTRY = 'ci/nx/projects.json'
const CACHE_HITS = new Set(['local-cache', 'local-cache-kept-existing', 'remote-cache'])

const toTarget = spec => ({
  executor: 'nx:run-commands',
  cache: spec.cache === true,
  inputs: spec.inputs,
  outputs: spec.outputs,
  options: { command: spec.command, cwd: '{workspaceRoot}' },
})

const toProject = project => ({
  name: project.name,
  root: project.root,
  implicitDependencies: project.implicitDependencies,
  tags: project.tags ?? [],
  targets: Object.fromEntries(Object.entries(project.targets ?? {}).map(([name, spec]) => [name, toTarget(spec)])),
})

const toResult = ({ task, status, code, terminalOutput }) => ({
  id: task.id,
  project: task.target.project,
  target: task.target.target,
  status,
  code,
  cacheHit: CACHE_HITS.has(status),
  startTime: task.startTime ?? null,
  endTime: task.endTime ?? null,
  terminalOutput: typeof terminalOutput === 'string' ? terminalOutput : '',
})

exports.name = 'legan-nx-plugin'

exports.createNodes = [
  REGISTRY,
  (files, _options, context) => files.map(file => {
    const { projects } = JSON.parse(readFileSync(join(context.workspaceRoot, file), 'utf8'))
    return [file, { projects: Object.fromEntries(projects.map(project => [project.root, toProject(project)])) }]
  }),
]

exports.postTasksExecution = async (_options, context) => {
  const file = process.env.LEGAN_NX_RESULTS_FILE
  if (!file) return
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    const results = Object.values(context.taskResults).map(toResult).sort((a, b) => a.id.localeCompare(b.id))
    writeFileSync(temporary, JSON.stringify({ startTime: context.startTime, endTime: context.endTime, results }) + '\n')
    renameSync(temporary, file)
  } catch (error) {
    rmSync(temporary, { force: true })
    process.stderr.write(`legan-nx-plugin could not write the task results to ${file}: ${error.message}\n`)
  }
}
