// The engine lists what a module touches by reading its source, and follows `$`
// only into function declarations, so these are not arrow functions.
import type { EngineInterface } from 'claude-code'

import type { Run } from '../types'
import type { Scored } from './accuracy'
import type { Past } from './estimate'
import { progress } from './run'
import type { HistoryRow } from './stats'

/** Enough for years of prompts, and well under the 4 MiB one read may return. */
const MAX_ROWS = 10_000
const MAX_ATTEMPTS = 10
const SESSION_LOG_DAYS = 30

async function folder($: EngineInterface): Promise<string> {
  const config = await $.env.get('CLAUDE_CONFIG_DIR')
  const home = (await $.env.get('USERPROFILE')) || (await $.env.get('HOME'))

  return `${config || `${home}/.claude`}/time-left`
}

function rowsOf<T>(text: string): T[] {
  return text.split('\n').flatMap(line => {
    try {
      return line === '' ? [] : [JSON.parse(line) as T]
    } catch {
      // Another session can be halfway through a write; skip the cut line.
      return []
    }
  })
}

async function readRows<T>($: EngineInterface, name: string): Promise<T[]> {
  const path = `${await folder($)}/${name}`

  return (await $.fs.exists(path)) ? rowsOf<T>(await $.fs.read(path)) : []
}

/** Appends rows without losing ones another session adds at the same moment. */
async function appendRows($: EngineInterface, name: string, rows: object[]): Promise<void> {
  const path = `${await folder($)}/${name}`

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const isThere = await $.fs.exists(path)
    const ifVersion = isThere ? (await $.fs.stat(path)).version : 0
    const lines = isThere ? (await $.fs.read(path)).split('\n').filter(line => line !== '') : []
    const all = [...lines, ...rows.map(row => JSON.stringify(row))].slice(-MAX_ROWS)
    const text = `${all.join('\n')}\n`

    // No version means there is nothing to check against, so just write.
    if (ifVersion === undefined) return $.fs.write(path, text)
    if ((await $.fs.write(path, text, { ifVersion })).isSet) return
  }

  throw new Error(`${name} kept changing; this prompt was not recorded`)
}

/** Every finished prompt, oldest first, leaving out rows that hold no duration. */
export async function readHistory($: EngineInterface): Promise<HistoryRow[]> {
  return (await readRows<HistoryRow>($, 'history.jsonl')).filter(row => row.durationMs >= 0)
}

/** How long finished prompts and their steps took, from every session. */
export async function readPast($: EngineInterface): Promise<Past> {
  const rows = await readHistory($)

  return {
    prompts: rows.map(row => row.durationMs),
    steps: rows.filter(row => row.tasksDone > 0).map(row => row.durationMs / row.tasksDone),
  }
}

export async function readScored($: EngineInterface): Promise<Scored[]> {
  return readRows<Scored>($, 'estimates.jsonl')
}

/** Adds a finished run to the history, and scores the estimates it showed. */
export async function recordRun($: EngineInterface, run: Run, endedAt: number): Promise<void> {
  const steps = progress(run)
  const durationMs = endedAt - run.startedAt
  const row: HistoryRow = {
    run: `${run.sessionId}:${run.startedAt}`,
    endedAt: new Date(endedAt).toISOString(),
    durationMs,
    promptChars: run.promptChars,
    tools: run.tools.length,
    tasksDone: steps?.done ?? 0,
    tasksTotal: steps?.total ?? 0,
  }
  await appendRows($, 'history.jsonl', [row])

  if (run.samples.length > 0) {
    const scored: Scored[] = run.samples.map(sample => ({
      run: row.run,
      ...sample,
      actual: durationMs - sample.elapsed,
    }))
    await appendRows($, 'estimates.jsonl', scored)
  }
}

/** The session's latest prompt: its start, its tool calls and its task list. */
export async function writeSession($: EngineInterface, run: Run): Promise<void> {
  const { samples: _samples, turnId: _turnId, ...kept } = run
  const readable = {
    ...kept,
    startedAt: new Date(run.startedAt).toISOString(),
    endedAt: run.endedAt === null ? null : new Date(run.endedAt).toISOString(),
    listedAt: run.listedAt === null ? null : new Date(run.listedAt).toISOString(),
    finishedAt: run.finishedAt.map(at => new Date(at).toISOString()),
    tools: run.tools.map(call => ({ ...call, at: new Date(call.at).toISOString() })),
  }

  await $.fs.write(
    `${await folder($)}/sessions/${run.sessionId}.json`,
    `${JSON.stringify(readable, null, 1)}\n`,
  )
}

export async function pruneSessions($: EngineInterface): Promise<void> {
  const path = `${await folder($)}/sessions`
  if (!(await $.fs.exists(path))) return

  const oldest = (await $.clock.now()) - SESSION_LOG_DAYS * 86_400_000
  for (const entry of await $.fs.list(path)) {
    if (entry.kind === 'file' && entry.mtimeMs < oldest) {
      await $.fs.remove(`${path}/${entry.name}`)
    }
  }
}
