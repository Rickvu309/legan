import { test } from 'node:test'

test('waits for the limit of the job', async () => {
  await new Promise(resolve => setInterval(resolve.bind, 1000, null))
})
