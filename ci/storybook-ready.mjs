import { pathToFileURL } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'

const LIMIT_MS = 12 * 60 * 1000
const EVERY_MS = 5000

export async function ready({ jobs, wait = () => sleep(EVERY_MS), now = Date.now, limitMs = LIMIT_MS }) {
  const started = now()
  for (;;) {
    const book = (await jobs()).find(job => job.name === 'storybook')
    if (book?.status === 'completed') {
      if (book.conclusion === 'success') return
      throw new Error(`storybook ${book.conclusion}`)
    }
    if (now() - started > limitMs) throw new Error('storybook did not finish')
    await wait()
  }
}

async function jobsOf({ token, repo, run, api = 'https://api.github.com' }) {
  const jobs = []
  for (let page = 1; ; page += 1) {
    const response = await fetch(`${api}/repos/${repo}/actions/runs/${run}/jobs?filter=latest&per_page=100&page=${page}`, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
    })
    if (!response.ok) throw new Error(`storybook jobs ${response.status}`)
    const body = await response.json()
    jobs.push(...body.jobs)
    if (body.jobs.length < 100) return jobs
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const token = process.env.GH_TOKEN
  const repo = process.env.GITHUB_REPOSITORY
  const run = process.env.GITHUB_RUN_ID
  const api = process.env.GITHUB_API_URL
  if (!token || !repo || !run) {
    console.error('GH_TOKEN, GITHUB_REPOSITORY and GITHUB_RUN_ID are required')
    process.exitCode = 2
  } else {
    try {
      await ready({ jobs: () => jobsOf({ token, repo, run, api }) })
    } catch (error) {
      console.error(error.message)
      process.exitCode = 1
    }
  }
}
