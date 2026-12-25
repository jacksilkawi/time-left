import type { Estimate, Run } from '../types'
import { progress } from './run'

/** A spread needs two finished tasks; below that there is no honest range. */
export const MIN_TASKS = 2
export const MIN_PROMPTS = 5

/** Student's t for a two-sided 80% range, by degrees of freedom from 1. */
const T80 = [3.078, 1.886, 1.638, 1.533, 1.476, 1.44, 1.415, 1.397, 1.383, 1.372]
const T80_LARGE = 1.3

/** Never claim to know a task-based estimate to better than 10%. */
const MIN_MARGIN = 0.1

const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

export const quantile = (sorted: number[], at: number): number => {
  const position = (sorted.length - 1) * at
  const below = Math.floor(position)
  const low = sorted[below] ?? 0
  const high = sorted[below + 1] ?? low

  return low + (high - low) * (position - below)
}

/** How long each finished task took; ones finished together share the time. */
const taskTimes = (run: Run): number[] => {
  const times: number[] = []
  let from = run.listedAt ?? run.startedAt

  for (const at of new Set(run.finishedAt)) {
    const together = run.finishedAt.filter(other => other === at).length
    times.push(...Array<number>(together).fill((at - from) / together))
    from = at
  }

  return times
}

const fromTasks = (run: Run, left: number): Estimate | null => {
  const times = taskTimes(run)
  const count = times.length

  if (count < MIN_TASKS) {
    return null
  }

  const mean = average(times)
  const mid = mean * left
  const variance = times.reduce((sum, time) => sum + (time - mean) ** 2, 0) / (count - 1)
  // A prediction range: the tasks left vary, and so does the average itself.
  const spread = Math.sqrt(variance * (left + left ** 2 / count))
  const margin = Math.max((T80[count - 2] ?? T80_LARGE) * spread, mid * MIN_MARGIN)

  return { basis: 'tasks', low: Math.max(0, mid - margin), mid, high: mid + margin }
}

const fromHistory = (elapsed: number, pastDurations: readonly number[]): Estimate | null => {
  const longer = pastDurations.filter(past => past >= elapsed).sort((a, b) => a - b)

  if (longer.length < MIN_PROMPTS) {
    return null
  }

  return {
    basis: 'history',
    low: quantile(longer, 0.1) - elapsed,
    mid: quantile(longer, 0.5) - elapsed,
    high: quantile(longer, 0.9) - elapsed,
  }
}

/** The time left, or null when there is too little data to say. */
export const estimate = (
  run: Run,
  now: number,
  pastDurations: readonly number[],
): Estimate | null => {
  const steps = progress(run)

  if (steps === null) {
    return fromHistory(now - run.startedAt, pastDurations)
  }

  return steps.done === steps.total ? null : fromTasks(run, steps.total - steps.done)
}

/** Exact to the second: `45s`, `3m 05s`, `1h 02m 05s`. */
export const exact = (ms: number): string => {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const pad = (value: number) => String(value).padStart(2, '0')
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]

  if (h > 0) return `${h}h ${pad(m)}m ${pad(s)}s`
  return m > 0 ? `${m}m ${pad(s)}s` : `${s}s`
}

/** As coarse as an estimate deserves: `20s`, `4m`, `1h 5m`. */
export const rough = (ms: number): string => {
  const seconds = Math.round(ms / 5000) * 5

  if (seconds < 60) return `${seconds}s`
  const minutes = Math.round(ms / 60_000)
  if (minutes < 60) return `${minutes}m`
  return minutes % 60 === 0 ? `${minutes / 60}h` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

const range = ({ low, high }: Estimate): string => {
  const [from, to] = [rough(low), rough(high)]

  if (to === '0s') return 'a few seconds left'
  if (from === to) return `~${to} left`
  return from === '0s' ? `up to ${to} left` : `${from}–${to} left`
}

/** The line people see. */
export const describe = (run: Run, now: number, pastDurations: readonly number[]): string => {
  const steps = progress(run)
  const stepsText = steps === null ? [] : [`${steps.done}/${steps.total} steps`]
  const elapsed = exact((run.endedAt ?? now) - run.startedAt)

  if (run.endedAt !== null) {
    const ending = run.outcome === 'done' ? 'done in' : 'stopped after'
    return [`${ending} ${elapsed}`, ...stepsText].join(' · ')
  }

  const found = estimate(run, now, pastDurations)
  const isLastStepDone = steps !== null && steps.done === steps.total
  const left = found ? range(found) : isLastStepDone ? 'finishing up' : 'estimating...'

  return [elapsed, ...stepsText, left].join(' · ')
}
