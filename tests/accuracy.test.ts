import { expect, test } from 'claude-code/testing'

import { report } from '../hooks/accuracy'
import type { Scored } from '../hooks/accuracy'

const MINUTE = 60_000

const row = (run: string, mid: number, actual: number, basis: Scored['basis'] = 'tasks') => ({
  run,
  basis,
  elapsed: 0,
  low: (mid - 2) * MINUTE,
  mid: mid * MINUTE,
  high: (mid + 2) * MINUTE,
  actual: actual * MINUTE,
})

test('says so when nothing has been scored', () => {
  expect(report([])).toContain('No estimates recorded yet')
})

test('reports the share in range, the typical miss and the direction', () => {
  const text = report([row('a', 10, 11), row('b', 10, 15)])

  expect(text).toContain('From the task list (2 prompts, 2 estimates)')
  expect(text).toContain('inside the range 50% of the time')
  // Misses of 1 and 5 minutes, both too short.
  expect(text).toContain('middle of the range: 3m 00s')
  expect(text).toContain('usually 3m 00s too short')
  expect(text).toContain('From past prompts: nothing recorded yet.')
})

test('a miss of about a second is not rounded away', () => {
  const text = report([row('a', 2 / 60, 3.4 / 60)])

  expect(text).toContain('middle of the range: 1s (41%')
  expect(text).toContain('usually 1s too short')
})

test('counts each prompt once, however many estimates it had', () => {
  const long = Array.from({ length: 9 }, () => row('long', 10, 20))

  expect(report([...long, row('short', 10, 10)])).toContain('inside the range 50% of the time')
})
