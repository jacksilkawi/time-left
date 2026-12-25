import { exact, plural, quantile } from './estimate'

/** One finished prompt, as the history file keeps it. */
export type HistoryRow = {
  run: string
  endedAt: string
  durationMs: number
  promptChars: number
  tools: number
  tasksDone: number
  tasksTotal: number
}

const WEEK_MS = 7 * 86_400_000

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

const section = (title: string, rows: HistoryRow[]): string => {
  if (rows.length === 0) return `${title}: no finished prompts.`
  const times = rows.map(row => row.durationMs).sort((a, b) => a - b)

  return [
    title,
    `- Claude worked ${exact(sum(times))} on ${plural(rows.length, 'prompt')}`,
    `- Typical prompt: ${exact(quantile(times, 0.5))}. Longest: ${exact(quantile(times, 1))}`,
    `- ${plural(sum(rows.map(row => row.tasksDone)), 'step')} finished, ${plural(sum(rows.map(row => row.tools)), 'tool call')}`,
  ].join('\n')
}

export const stats = (rows: HistoryRow[], now: number): string => {
  const first = rows[0]
  if (first === undefined) {
    return 'Nothing recorded yet. Finish a prompt and it will show up here.'
  }

  return [
    section('Last 7 days', rows.filter(row => now - Date.parse(row.endedAt) < WEEK_MS)),
    section(`Since ${first.endedAt.slice(0, 10)}`, rows),
  ].join('\n\n')
}
