export const WORKFLOW = 'remote.yml'
export const LANE_TASKS = ['static', 'ui', 'storybook', 'stories', 'a11y', 'parity', 'cli-unit', 'cli', 'server', 'runner', 'site', 'docs', 'image', 'journeys', 'factory']
export const STORY_TASKS = ['stories', 'a11y', 'parity']
export const LIMITS = { only: 200, files: 20, steps: 80, step: 400, rounds: [1, 30], issues: [0, 20000], shards: 12 }
