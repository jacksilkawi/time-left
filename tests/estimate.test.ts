import { describe as group, expect, test } from 'claude-code/testing'

import { describe, estimate, exact, rough } from '../hooks/estimate'
import { endRun, progress, startRun, withTool } from '../hooks/run'
import type { Run, TaskStatus } from '../types'

const NONE = { prompts: [], steps: [] }

const SECOND = 1000
const MINUTE = 60 * SECOND

const fresh = (previous: Run | null = null) =>
  startRun(previous, 's1', 't1', { startedAt: 0, promptChars: 10 })

const call = (run: Run, at: number, tool: string, input: unknown, response: unknown = {}) =>
  withTool(run, { tool, ok: true, ms: 5, isSubagent: false, input, response }, at)

const todos = (run: Run, at: number, ...statuses: TaskStatus[]) =>
  call(run, at, 'TodoWrite', { todos: statuses.map(status => ({ status })) })

group('estimate from the task list', () => {
  test('is the average time per finished task times the tasks left', () => {
    let run = todos(fresh(), 0, 'in_progress', 'pending', 'pending', 'pending', 'pending')
    run = todos(run, 2 * MINUTE, 'completed', 'in_progress', 'pending', 'pending', 'pending')
    run = todos(run, 6 * MINUTE, 'completed', 'completed', 'in_progress', 'pending', 'pending')
    const found = estimate(run, 6 * MINUTE, NONE)

    // Two tasks took 2 and 4 minutes: 3 on average, with 3 left.
    expect(found?.basis).toBe('tasks')
    expect(found?.mid).toBe(9 * MINUTE)
    expect(found!.low < found!.mid && found!.mid < found!.high).toBe(true)
  })

  test('starts at once from a built-in guess, then uses the first finished step', () => {
    let run = todos(fresh(), 0, 'in_progress', 'pending', 'pending')
    expect(estimate(run, 0, NONE)).toMatchObject({ basis: 'guess', mid: 3 * 90 * SECOND })
    expect(describe(run, SECOND, NONE)).toBe('1s · 0/3 steps · roughly 1m–18m left')

    run = todos(run, MINUTE, 'completed', 'in_progress', 'pending')
    expect(estimate(run, MINUTE, NONE)).toMatchObject({ basis: 'tasks', mid: 2 * MINUTE })
  })

  test('prefers the usual step of past prompts to the built-in guess', () => {
    const run = todos(fresh(), 0, 'in_progress', 'pending')
    const past = { prompts: [], steps: [2, 4, 30].map(minutes => minutes * MINUTE) }

    expect(estimate(run, 0, past)).toMatchObject({ basis: 'history', mid: 8 * MINUTE })
  })

  test('counts down during a step, and grows when a step overruns', () => {
    let run = todos(fresh(), 0, 'in_progress', 'pending', 'pending')
    run = todos(run, MINUTE, 'completed', 'in_progress', 'pending')
    const mid = (spent: number) => estimate(run, MINUTE + spent, NONE)?.mid

    expect(mid(30 * SECOND)).toBe(90 * SECOND)
    // Three minutes in, steps average two minutes, and this one needs half as long again.
    expect(mid(3 * MINUTE)).toBe(3.5 * MINUTE)
  })

  test('narrows as steps finish', () => {
    const width = (done: number) => {
      const statuses = (finished: number) =>
        Array.from({ length: 6 }, (_, i): TaskStatus => (i < finished ? 'completed' : 'pending'))
      let run = todos(fresh(), 0, ...statuses(0))
      for (let i = 1; i <= done; i += 1) run = todos(run, i * MINUTE, ...statuses(i))
      const { low, high } = estimate(run, done * MINUTE, NONE)!
      return high / low
    }

    expect(width(0) > width(1) && width(1) > width(2) && width(2) > width(3)).toBe(true)
  })

  test('is wider when finished tasks took uneven times', () => {
    const after = (first: number) => {
      let run = todos(fresh(), 0, 'in_progress', 'pending', 'pending')
      run = todos(run, first, 'completed', 'in_progress', 'pending')
      return estimate(todos(run, 4 * MINUTE, 'completed', 'completed', 'in_progress'), 0, NONE)!
    }
    const [even, uneven] = [after(2 * MINUTE), after(MINUTE)]

    expect(even.mid).toBe(uneven.mid)
    expect(uneven.high - uneven.low > even.high - even.low).toBe(true)
    // Perfectly even tasks still do not promise an exact answer.
    expect(even.high > even.low).toBe(true)
  })

  test('does not time tasks that were finished when the list appeared', () => {
    let run = todos(fresh(), MINUTE, 'completed', 'completed', 'in_progress', 'pending')
    expect(progress(run)).toEqual({ done: 2, total: 4 })
    expect(estimate(run, 2 * MINUTE, NONE)?.basis).toBe('guess')
    run = todos(run, 2 * MINUTE, 'completed', 'completed', 'completed', 'in_progress')
    expect(run.finishedAt).toEqual([2 * MINUTE])
  })

  test('splits the time between tasks finished together', () => {
    let run = todos(fresh(), 0, 'in_progress', 'pending', 'pending')
    run = todos(run, 4 * MINUTE, 'completed', 'completed', 'in_progress')

    expect(estimate(run, 4 * MINUTE, NONE)?.mid).toBe(2 * MINUTE)
  })

  test('says it is finishing up once every step is done', () => {
    let run = todos(fresh(), 0, 'in_progress')
    run = todos(run, MINUTE, 'completed')

    expect(describe(run, 65 * SECOND, NONE)).toBe('1m 05s · 1/1 steps · finishing up')
  })
})

group('estimate from past prompts', () => {
  const past = { ...NONE, prompts: [1, 2, 3, 10, 20, 30, 40, 50].map(m => m * MINUTE) }

  test('uses only prompts that ran at least as long as this one has', () => {
    const found = estimate(fresh(), 10 * MINUTE, past)

    // Of 10, 20, 30, 40 and 50 minutes the median is 30, so 20 are left.
    expect(found?.basis).toBe('history')
    expect(found?.mid).toBe(20 * MINUTE)
    expect(found?.low).toBe(4 * MINUTE)
    expect(found?.high).toBe(36 * MINUTE)
  })

  test('mixes in built-in guesses with fewer than five such prompts, and says so', () => {
    expect(estimate(fresh(), 11 * MINUTE, past)?.basis).toBe('guess')
    expect(describe(fresh(), 11 * MINUTE, past)).toBe('11m 00s · roughly 3m–39m left')
    expect(describe(fresh(), SECOND, NONE)).toBe('1s · roughly 35s–2m left')
  })
})

group('task list tracking', () => {
  test('follows TaskCreate and TaskUpdate', () => {
    let run = fresh()
    for (const id of ['1', '2', '3']) {
      run = call(run, 0, 'TaskCreate', { subject: 'secret title' }, { task: { id } })
    }
    run = call(run, 1, 'TaskUpdate', { taskId: '1', status: 'completed' }, { success: true })
    run = call(run, 2, 'TaskUpdate', { taskId: '3', status: 'deleted' }, { success: true })
    run = call(run, 3, 'TaskUpdate', { taskId: '2', status: 'completed' }, { success: false })

    expect(progress(run)).toEqual({ done: 1, total: 2 })
    expect(JSON.stringify(run).includes('secret title')).toBe(false)
  })

  test("follows the desktop app's plan, whose last step the app ticks off", () => {
    const plan = 'mcp__ccd_turn__update_plan'
    const items = ['in_progress', 'pending', 'pending', 'pending'].map(status => ({ status }))
    let run = call(fresh(), 0, plan, { items })
    run = call(run, 1, plan, { advance: true })
    expect(progress(run)).toEqual({ done: 1, total: 4 })
    run = call(run, 2, plan, { done: [2, 3], start: 4 })
    expect(progress(run)).toEqual({ done: 3, total: 4 })

    expect(progress(endRun(run, 3, 'done'))).toEqual({ done: 4, total: 4 })
    expect(progress(endRun(run, 3, 'stopped'))).toEqual({ done: 3, total: 4 })
  })

  test("ignores subagents' lists and failed calls, but still counts the calls", () => {
    const input = { todos: [{ status: 'pending' }] }
    const base = { tool: 'TodoWrite', ms: null, input, response: null }
    let run = withTool(fresh(), { ...base, ok: true, isSubagent: true }, 0)
    run = withTool(run, { ...base, ok: false, isSubagent: false }, 0)

    expect(progress(run)).toBeNull()
    expect(run.tools.length).toBe(2)
  })

  test('carries unfinished tasks into the next prompt once it uses the list', () => {
    let run = fresh()
    for (const id of ['1', '2', '3']) {
      run = call(run, 0, 'TaskCreate', {}, { task: { id } })
    }
    run = call(run, 1, 'TaskUpdate', { taskId: '1', status: 'completed' })
    const next = fresh(endRun(run, 2, 'done'))
    expect(progress(next)).toBeNull()

    const resumed = call(next, 3, 'TaskUpdate', { taskId: '2', status: 'in_progress' })
    expect(progress(resumed)).toEqual({ done: 0, total: 2 })
  })
})

group('wording', () => {
  test('elapsed time is exact to the second', () => {
    expect(exact(999)).toBe('0s')
    expect(exact(59_999)).toBe('59s')
    expect(exact(3 * MINUTE + 5 * SECOND)).toBe('3m 05s')
    expect(exact(62 * MINUTE + 5 * SECOND)).toBe('1h 02m 05s')
  })

  test('estimates are rounded', () => {
    expect(rough(2_000)).toBe('0s')
    expect(rough(43_000)).toBe('45s')
    expect(rough(58_000)).toBe('1m')
    expect(rough(4.4 * MINUTE)).toBe('4m')
    expect(rough(59.8 * MINUTE)).toBe('1h')
    expect(rough(65 * MINUTE)).toBe('1h 5m')
  })

  test('a range shows both ends, or one when they agree or the low end is nothing', () => {
    const at = (...minutes: number[]) =>
      describe(fresh(), 0, { ...NONE, prompts: minutes.map(value => value * MINUTE) })

    expect(at(5, 5, 5, 5, 5)).toBe('0s · ~5m left')
    expect(at(10, 20, 30, 40, 50)).toBe('0s · 14m–46m left')
    expect(at(0, 0, 5, 10, 10)).toBe('0s · up to 10m left')
    expect(at(0, 0, 0, 0, 0)).toBe('0s · a few seconds left')
  })
})
