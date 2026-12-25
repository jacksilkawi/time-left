import type { Estimate } from '../types'
import { exact, quantile } from './estimate'

/** One recorded estimate beside what really happened. Times in milliseconds. */
export type Scored = Estimate & { run: string; elapsed: number; actual: number }

type PromptScore = { inRange: number; miss: number; missShare: number; bias: number }

const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

const median = (values: number[]) => quantile([...values].sort((a, b) => a - b), 0.5)

/** One score per prompt, so a long prompt with many samples counts once. */
const scorePrompts = (rows: Scored[]): PromptScore[] => {
  const prompts = new Map<string, Scored[]>()
  for (const row of rows) {
    prompts.set(row.run, [...(prompts.get(row.run) ?? []), row])
  }

  return [...prompts.values()].map(samples => ({
    inRange: average(samples.map(s => (s.actual >= s.low && s.actual <= s.high ? 1 : 0))),
    miss: average(samples.map(s => Math.abs(s.mid - s.actual))),
    missShare: average(samples.map(s => Math.abs(s.mid - s.actual) / Math.max(s.actual, 1000))),
    bias: average(samples.map(s => s.mid - s.actual)),
  }))
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

const section = (title: string, rows: Scored[]): string => {
  if (rows.length === 0) {
    return `${title}: nothing recorded yet.`
  }

  const scores = scorePrompts(rows)
  const percent = (value: number) => `${Math.round(value * 100)}%`
  const bias = median(scores.map(score => score.bias))
  const lean =
    Math.abs(bias) < 1000
      ? 'no lean either way'
      : `usually ${exact(Math.abs(bias))} too ${bias > 0 ? 'long' : 'short'}`

  return [
    `${title} (${plural(scores.length, 'prompt')}, ${plural(rows.length, 'estimate')})`,
    `- Actual time landed inside the range ${percent(average(scores.map(s => s.inRange)))} of the time (target 80%)`,
    `- Typical miss from the middle of the range: ${exact(median(scores.map(s => s.miss)))} (${percent(median(scores.map(s => s.missShare)))} of the time that was left)`,
    `- Direction: ${lean}`,
  ].join('\n')
}

export const report = (rows: Scored[]): string => {
  if (rows.length === 0) {
    return 'No estimates recorded yet. They are scored when a prompt that showed an estimate finishes.'
  }

  return [
    'How accurate time-left has been',
    section('From the task list', rows.filter(row => row.basis === 'tasks')),
    section('From past prompts', rows.filter(row => row.basis === 'history')),
    section('First guesses', rows.filter(row => row.basis === 'guess')),
  ].join('\n\n')
}
