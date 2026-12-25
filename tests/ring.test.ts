import { expect, test } from 'claude-code/testing'

import { ring, ringGlyph, ringSvg, ringText } from '../hooks/ring'
import { endRun, startRun, withTool } from '../hooks/run'
import type { TaskStatus } from '../types'

const MINUTE = 60_000
const NONE = { prompts: [], steps: [] }

const fresh = () => startRun(null, 's1', 't1', { startedAt: 0, promptChars: 10 })

const listed = (at: number, ...statuses: TaskStatus[]) => {
  const input = { todos: statuses.map(status => ({ status })) }
  return withTool(fresh(), { tool: 'TodoWrite', ok: true, ms: 1, isSubagent: false, input, response: {} }, at)
}

test('the circle turns while nothing says how far along the prompt is', () => {
  const unknown = ring(fresh(), MINUTE, NONE)

  expect(unknown).toEqual({ state: 'working', share: null })
  expect(ringSvg(unknown, 0) === ringSvg(unknown, 1)).toBe(false)
  expect([0, 1, 2, 3].map(second => ringGlyph(unknown, second)).join('')).toBe('◐◓◑◒')
})

test('the circle fills with the share of the time that has passed', () => {
  // Two steps guessed at 90 seconds each: 45 seconds is a quarter of the way.
  const quarter = ring(listed(0, 'in_progress', 'pending'), 45_000, NONE)
  expect(quarter).toEqual({ state: 'working', share: 0.25 })
  expect(ringText(quarter)).toBe('About 25% done')
  expect(ringGlyph(quarter, 0)).toBe('◔')

  const half = ring(fresh(), 10 * MINUTE, { ...NONE, prompts: Array<number>(5).fill(20 * MINUTE) })
  expect(half.share).toBe(0.5)
})

test('only a finished prompt fills the circle', () => {
  const run = listed(0, 'completed', 'completed')
  expect(ring(run, MINUTE, NONE).share! < 1).toBe(true)

  const done = ring(endRun(run, MINUTE, 'done'), 2 * MINUTE, NONE)
  expect(done).toEqual({ state: 'done', share: 1 })
  expect(ringGlyph(done, 0)).toBe('●')

  const stopped = endRun(listed(0, 'completed', 'in_progress'), MINUTE, 'stopped')
  expect(ring(stopped, MINUTE, NONE)).toEqual({ state: 'stopped', share: 0.5 })
})