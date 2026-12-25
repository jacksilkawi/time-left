import type { Estimate, Run } from '../types'
import { progress } from './run'

/** Finished prompts, in milliseconds: how long each took, and its average step. */
export type Past = { prompts: readonly number[]; steps: readonly number[] }

/** With fewer past examples than this, an estimate leans on the built-in guesses. */
export const MIN_PROMPTS = 5
export const MIN_STEPS = 3

/** Built-in guess for one step. */
const FIRST_STEP_MS = 90_000
/** Built-in guess for a whole prompt, as multiples of how long it has run. */
const FIRST_PROMPT = [1.1, 1.3, 1.6, 2.2, 4.6]
const FIRST_PROMPT_MS = 30_000

/**
 * How unlike each other steps are, on a log scale: within one prompt, and
 * between prompts. The first counts as this many observed steps.
 */
const STEP_SPREAD = 0.8
const STEP_SPREAD_WEIGHT = 3
const PROMPT_SPREAD = 1
/** Standard deviations either side that hold 80% of a normal distribution. */
const Z80 = 1.28
/** A step that overruns is taken to need this much of its time so far again. */
const OVERRUN = 0.5

const average = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length

export const quantile = (sorted: readonly number[], at: number): number => {
  const position = (sorted.length - 1) * at
  const below = Math.floor(position)
  const low = sorted[below] ?? 0
  const high = sorted[below + 1] ?? low

  return low + (high - low) * (position - below)
}

const ascending = (values: readonly number[]) => [...values].sort((a, b) => a - b)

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

/** How far off an estimate can be, as a factor either way. */
const doubt = (times: number[], left: number): number => {
  const count = times.length
  const logs = times.map(time => Math.log(Math.max(time, 1000)))
  const squares = logs.reduce((sum, log) => sum + (log - average(logs)) ** 2, 0)
  const variance =
    (STEP_SPREAD_WEIGHT * STEP_SPREAD ** 2 + squares) /
    (STEP_SPREAD_WEIGHT + Math.max(count - 1, 0))
  // The steps left vary, and so does the average they are measured by.
  const ofAverage = count > 0 ? variance / count : PROMPT_SPREAD ** 2

  return Math.exp(Z80 * Math.sqrt(variance / left + ofAverage))
}

/**
 * The average time per finished task times the tasks left, counting down while a
 * task runs. Before the first one finishes, a typical step stands in for it.
 */
const fromTasks = (run: Run, now: number, left: number, past: Past): Estimate => {
  const times = taskTimes(run)
  const isPastKnown = past.steps.length >= MIN_STEPS
  const typical = isPastKnown ? quantile(ascending(past.steps), 0.5) : FIRST_STEP_MS
  const known = times.length > 0 ? times : [typical]
  const spent = Math.max(0, now - (run.finishedAt.at(-1) ?? run.listedAt ?? run.startedAt))

  // A step running longer than average already says the average is too low.
  const step = spent > average(known) ? average([...known, spent]) : average(known)
  const mid = Math.max(step - spent, spent * OVERRUN) + step * (left - 1)
  const factor = doubt(times, left)

  return {
    basis: times.length > 0 ? 'tasks' : isPastKnown ? 'history' : 'guess',
    low: mid / factor,
    mid,
    high: mid * factor,
  }
}

const fromPrompts = (elapsed: number, prompts: readonly number[]): Estimate => {
  const longer = prompts.filter(past => past >= elapsed)
  const isKnown = longer.length >= MIN_PROMPTS
  const stand = FIRST_PROMPT.map(times => times * Math.max(elapsed, FIRST_PROMPT_MS))
  const totals = ascending(isKnown ? longer : [...longer, ...stand])

  return {
    basis: isKnown ? 'history' : 'guess',
    low: quantile(totals, 0.1) - elapsed,
    mid: quantile(totals, 0.5) - elapsed,
    high: quantile(totals, 0.9) - elapsed,
  }
}

/** The time left, or null when every step is done and only the answer remains. */
export const estimate = (run: Run, now: number, past: Past): Estimate | null => {
  const steps = progress(run)

  if (steps === null) {
    return fromPrompts(now - run.startedAt, past.prompts)
  }

  return steps.done === steps.total ? null : fromTasks(run, now, steps.total - steps.done, past)
}

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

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

const range = ({ basis, low, high }: Estimate): string => {
  const [from, to] = [rough(low), rough(high)]
  const about = basis === 'guess' ? 'roughly ' : ''

  if (to === '0s') return 'a few seconds left'
  if (from === to) return `${about || '~'}${to} left`
  return from === '0s' ? `${about}up to ${to} left` : `${about}${from}–${to} left`
}

/** The line people see. */
export const describe = (run: Run, now: number, past: Past): string => {
  const steps = progress(run)
  const stepsText = steps === null ? [] : [`${steps.done}/${steps.total} steps`]
  const elapsed = exact((run.endedAt ?? now) - run.startedAt)

  if (run.endedAt !== null) {
    const ending = run.outcome === 'done' ? 'done in' : 'stopped after'
    return [`${ending} ${elapsed}`, ...stepsText].join(' · ')
  }

  const found = estimate(run, now, past)

  return [elapsed, ...stepsText, found ? range(found) : 'finishing up'].join(' · ')
}
