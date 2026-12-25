import { expect, test } from 'claude-code/testing'

import { stats } from '../hooks/stats'
import type { HistoryRow } from '../hooks/stats'

const MINUTE = 60_000
const NOW = Date.UTC(2026, 0, 10)

const prompt = (day: string, minutes: number, tools: number, tasksDone: number): HistoryRow => ({
  run: day,
  endedAt: `2026-01-${day}T12:00:00.000Z`,
  durationMs: minutes * MINUTE,
  promptChars: 10,
  tools,
  tasksDone,
  tasksTotal: tasksDone,
})

test('sums up the last 7 days and everything since the first prompt', () => {
  const rows = [prompt('01', 10, 4, 2), prompt('08', 2, 1, 1), prompt('09', 4, 5, 0)]

  expect(stats(rows, NOW)).toBe(
    [
      'Last 7 days',
      '- Claude worked 6m 00s on 2 prompts',
      '- Typical prompt: 3m 00s. Longest: 4m 00s',
      '- 1 step finished, 6 tool calls',
      '',
      'Since 2026-01-01',
      '- Claude worked 16m 00s on 3 prompts',
      '- Typical prompt: 4m 00s. Longest: 10m 00s',
      '- 3 steps finished, 10 tool calls',
    ].join('\n'),
  )
})

test('says so when there is nothing to sum up', () => {
  expect(stats([], NOW)).toContain('Nothing recorded yet')
  expect(stats([prompt('01', 1, 1, 0)], NOW)).toContain('Last 7 days: no finished prompts.')
})
