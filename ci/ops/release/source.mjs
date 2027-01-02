import { RAILWAY, runProgram } from './platform.mjs'

const QUERY = 'query($project:String!){project(id:$project){services{edges{node{name repoTriggers{edges{node{branch}}} serviceInstances{edges{node{rootDirectory source{repo}}}}}}}}}'

export async function sourceProblem({ root, env }) {
  const { code, stdout } = await runProgram('railway', ['api', QUERY, '--variables', JSON.stringify({ project: RAILWAY.project })], { cwd: root, env, timeout: 60_000 })
  let api
  try {
    api = JSON.parse(stdout).data.project.services.edges.map(edge => edge.node).find(node => node.name === RAILWAY.service)
  } catch {}
  if (code !== 0 || !api) return `Railway did not say where ${RAILWAY.service} gets its code`
  const places = api.serviceInstances.edges.map(edge => edge.node)
  const repo = api.repoTriggers.edges.length || places.some(place => place.source?.repo)
  if (repo) return `Railway also deploys ${RAILWAY.service} from GitHub by itself. Disconnect the repository in Railway under ${RAILWAY.service}, Settings, Source`
  const folder = places.map(place => place.rootDirectory).find(name => name && name !== '/')
  return folder ? `Railway looks for ${folder} inside the server folder that a release uploads. Clear Root Directory in Railway under ${RAILWAY.service}, Settings, Source` : null
}
