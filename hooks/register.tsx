import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { report } from './accuracy'
import { describe, estimate } from './estimate'
import { pruneSessions, readDurations, readScored, recordRun, writeSession } from './files'
import { endRun, startRun, withTool } from './run'
import type { ToolResult } from './run'

const COMMAND = 'time-left-accuracy'
const REFRESH_MS = 1000
/** The line changes every second; one estimate per half minute gets scored. */
const SAMPLE_MS = 30_000

const current = atom({ plugin: 'time-left', key: 'run' } as const, null)
const waiting = atom({ plugin: 'time-left', key: 'waiting' } as const, null)

/** How long past prompts took, read again as each turn starts. */
let durations: Promise<number[]> | undefined
let saving: Promise<void> = Promise.resolve()

function pastDurations($: EngineInterface): Promise<number[]> {
  durations ??= readDurations($)

  return durations
}

async function saveNow($: EngineInterface): Promise<void> {
  const run = await read($, current)
  if (run) await writeSession($, run)
}

/** Parallel tool calls end together; writes take turns so the newest lands last. */
function save($: EngineInterface): Promise<void> {
  saving = saving.catch(() => undefined).then(() => saveNow($))

  return saving
}

async function tick($: EngineInterface): Promise<void> {
  const run = await read($, current)
  if (run === null || run.endedAt !== null) return

  const now = await $.clock.now()
  const elapsed = now - run.startedAt
  const last = run.samples.at(-1)

  if (last === undefined || elapsed - last.elapsed >= SAMPLE_MS) {
    const found = estimate(run, now, await pastDurations($))
    if (found) {
      await update($, current, latest =>
        latest?.turnId === run.turnId && latest.endedAt === null
          ? { ...latest, samples: [...latest.samples, { ...found, elapsed }] }
          : latest,
      )
    }
  }
  $.ui.invalidate('ui.render')
}

async function draw($: EngineInterface): Promise<string | null> {
  const run = await read($, current)

  return run && describe(run, await $.clock.now(), await pastDurations($))
}

async function logTool($: EngineInterface, call: ToolResult): Promise<void> {
  const run = await read($, current)
  if (run === null || run.endedAt !== null) return

  const at = await $.clock.now()
  await update($, current, latest =>
    latest && latest.endedAt === null ? withTool(latest, call, at) : latest,
  )
  await save($)
}

/** Puts the line under an existing status line, or after it when rows are short. */
function beside(existing: string | null, line: string, maxRows: number): string {
  if (!existing) return line
  const rows = existing.split('\n').length

  return rows < maxRows ? `${existing}\n${line}` : `${existing}\u001b[0m · ${line}`
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: COMMAND,
      description: 'Show how accurate the time-left estimates have been',
      immediate: true,
    })
    $.clock.every(REFRESH_MS, () => tick($))
    await pruneSessions($)

    return next(e)
  })

  on('classic.UserPromptSubmit', async ($, e, next) => {
    const startedAt = await $.clock.now()
    // Only the length is kept, never the text.
    const promptChars = e.prompt.length
    await update($, waiting, () => ({ startedAt, promptChars }))

    return next(e)
  })

  // A prompt sent while Claude works joins the running turn, and a blocked one
  // never starts one: the clock restarts only when a turn does.
  on('turn.start', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)

    const submitted = e.text === '' ? null : await read($, waiting)
    const from = submitted ?? { startedAt: await $.clock.now(), promptChars: e.text.length }
    const sessionId = await $.session.id()
    durations = undefined
    await update($, current, previous => startRun(previous, sessionId, e.turnId, from))
    await update($, waiting, () => null)
    await save($)

    return next(e)
  })

  on('classic.PostToolUse', async ($, e, next) => {
    const result = await next(e)
    await logTool($, {
      tool: e.tool_name,
      ok: true,
      ms: e.duration_ms ?? null,
      isSubagent: e.agent_id !== undefined,
      input: e.tool_input,
      response: e.tool_response,
    })

    return result
  })

  on('classic.PostToolUseFailure', async ($, e, next) => {
    const result = await next(e)
    await logTool($, {
      tool: e.tool_name,
      ok: false,
      ms: e.duration_ms ?? null,
      isSubagent: e.agent_id !== undefined,
      input: e.tool_input,
      response: null,
    })

    return result
  })

  on('classic.Stop', async ($, e, next) => {
    const result = await next(e)
    // Another Stop hook can send Claude back to work; that is not the end.
    const isContinuing = result.block !== undefined || Boolean(result.additionalContext?.length)
    const run = await read($, current)
    if (isContinuing || run === null || run.endedAt !== null) return result

    const endedAt = await $.clock.now()
    const finished = endRun(run, endedAt, 'done')
    await update($, current, () => finished)
    await save($)
    await recordRun($, finished, endedAt)

    return result
  })

  // Stop does not fire for Esc or an API error. The clock has to stop there too,
  // but how long the prompt would have taken is unknown, so nothing is recorded.
  on('turn.complete', async ($, e, next) => {
    const run = await read($, current)
    if (e.reason !== 'answer' && run?.turnId === e.turnId && run.endedAt === null) {
      const endedAt = await $.clock.now()
      await update($, current, () => endRun(run, endedAt, 'stopped'))
      await save($)
    }

    return next(e)
  })

  on('ui.render', { component: 'StatusLine' }, async ($, e, next) => {
    const line = await draw($)
    if (line === null || e.props.maxRows === 0) return next(e)
    const text = beside(e.props.text, line, e.props.maxRows)

    return next({ ...e, props: { ...e.props, text } })
  })

  // Only the terminal has a status line; elsewhere the line goes above the prompt.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const line = e.surface === 'terminal' || e.props.hasSurvey ? null : await draw($)
    if (line === null) return next(e)
    const { Text } = $.ui.resolve(e)

    return (
      <Text dimColor tabular>
        {line}
      </Text>
    )
  })

  on('command.run', { command: COMMAND }, async $ => ({
    text: report(await readScored($)),
    isTextDisplayOnly: true,
  }))
}
