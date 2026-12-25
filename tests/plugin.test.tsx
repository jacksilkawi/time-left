import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

const START = Date.UTC(2026, 0, 1)
const MINUTE = 60_000
const HISTORY = '/home/me/.claude/time-left/history.jsonl'
const ESTIMATES = '/home/me/.claude/time-left/estimates.jsonl'
const PRIVATE_TEXT = 'my very private prompt'

type File = { text: string; version: number; mtimeMs: number }

/** Stands for the engine beneath the plugin: a clock, a disk and quiet hooks. */
const world = (on: On, seed: Record<string, string> = {}) => {
  const clock = mock.clock(on, { now: START })
  const files = new Map<string, File>(
    Object.entries(seed).map(([path, text]) => [path, { text, version: 1, mtimeMs: START }]),
  )
  const slashed = (path: string) => path.replaceAll('\\', '/').replace(/^[A-Za-z]:/, '')
  const at = (path: string) => files.get(slashed(path))
  /** What another session does to a file just before this one writes it, once. */
  const rivals = new Map<string, () => void>()

  mock.env(on, { HOME: '/home/me' })
  on('fs.exists', (_, e) => ({
    value: at(e.path) !== undefined || [...files.keys()].some(k => k.startsWith(`${slashed(e.path)}/`)),
  }))
  on('fs.read', (_, e) => ({ value: at(e.path)!.text }))
  on('fs.stat', (_, e) => {
    const { text, version, mtimeMs } = at(e.path)!
    return { value: { kind: 'file', size: text.length, mtimeMs, isLink: false, version } }
  })
  on('fs.list', (_, e) => ({
    value: [...files].flatMap(([path, file]) =>
      path.startsWith(`${slashed(e.path)}/`)
        ? [{
            name: path.slice(slashed(e.path).length + 1),
            kind: 'file' as const,
            size: file.text.length,
            mtimeMs: file.mtimeMs,
            isLink: false,
          }]
        : [],
    ),
  }))
  on('fs.remove', (_, e) => {
    files.delete(slashed(e.path))
    return { value: undefined }
  })
  on('fs.write', (_, e) => {
    const rival = rivals.get(slashed(e.path))
    rivals.delete(slashed(e.path))
    rival?.()
    const version = at(e.path)?.version ?? 0
    if (e.ifVersion !== undefined && e.ifVersion !== version) {
      return { value: { isSet: false, version } }
    }
    files.set(slashed(e.path), { text: e.text, version: version + 1, mtimeMs: clock.now() })
    return { value: e.ifVersion === undefined ? undefined : { isSet: true, version: version + 1 } }
  })
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 's1' }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('classic.UserPromptSubmit', () => ({}))
  on('classic.PostToolUse', () => ({}))
  on('classic.PostToolUseFailure', () => ({}))

  const rows = (path: string) =>
    (files.get(path)?.text ?? '').split('\n').filter(Boolean).map(line => JSON.parse(line))

  return { clock, files, rivals, rows }
}

const begin = ($: Engine) =>
  $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

const prompt = async ($: Engine, turnId = 't1', text = PRIVATE_TEXT) => {
  await $.classic.UserPromptSubmit({ prompt: text })
  await $.turn.start({ text, turnId })
}

const todos = ($: Engine, ...statuses: string[]) =>
  $.classic.PostToolUse({
    tool_name: 'TodoWrite',
    tool_input: { todos: statuses.map(status => ({ content: PRIVATE_TEXT, status })) },
    tool_response: {},
    tool_use_id: 'u1',
    duration_ms: 3,
  })

const stop = ($: Engine) => $.classic.Stop({ stop_hook_active: false })

const STATUS = {
  plugin: 'time-left',
  component: 'StatusLine',
  surface: 'terminal',
  requestId: 'status-line',
} as const

const statusLine = async ($: Engine, text: string | null, maxRows = 5): Promise<string> => {
  const props = { text, isManaged: false, isWorking: true, maxRows, columns: 80 }
  const ui = await $.ui.mount({ ...STATUS, props })
  const shown = (await ui.findAll({ type: 'Text' })).map(found => found.text).join('\n')
  await ui.unmount()

  return shown
}

/** The engine's own drawing of the status line: its text, as handed down. */
const drawText = (on: On) =>
  on('ui.render', { component: 'StatusLine' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    // A tree refuses escape codes, which only the real status line's text may hold.
    return <Text>{(e.props.text ?? '').replaceAll('\u001b[0m', '<reset>')}</Text>
  })

test('a finished prompt is added to the history, without its text', async ($, on) => {
  const { clock, files, rows } = world(on)
  on('classic.Stop', () => ({}))
  await begin($)
  await prompt($)
  await clock.advance(MINUTE)
  await todos($, 'completed', 'completed')
  await $.classic.PostToolUseFailure({
    tool_name: 'Bash',
    tool_input: { command: PRIVATE_TEXT },
    tool_use_id: 'u2',
    error: PRIVATE_TEXT,
  })
  await clock.advance(30_000)
  await stop($)

  expect(rows(HISTORY)).toEqual([
    {
      run: `s1:${START}`,
      endedAt: '2026-01-01T00:01:30.000Z',
      durationMs: 90_000,
      promptChars: PRIVATE_TEXT.length,
      tools: 2,
      tasksDone: 2,
      tasksTotal: 2,
    },
  ])

  const session = JSON.parse(files.get('/home/me/.claude/time-left/sessions/s1.json')!.text)
  expect(session.startedAt).toBe('2026-01-01T00:00:00.000Z')
  expect(session.tools).toEqual([
    { at: '2026-01-01T00:01:00.000Z', tool: 'TodoWrite', ok: true, ms: 3, isSubagent: false },
    { at: '2026-01-01T00:01:00.000Z', tool: 'Bash', ok: false, ms: null, isSubagent: false },
  ])
  for (const { text } of files.values()) {
    expect(text.includes(PRIVATE_TEXT)).toBe(false)
  }
})

test('the line ticks every second and keeps an existing status line', async ($, on) => {
  const { clock } = world(on)
  drawText(on)
  await begin($)
  expect(await statusLine($, 'my status')).toBe('my status')

  await prompt($)
  await clock.advance(7000)
  expect(await statusLine($, 'my status')).toBe('my status\n◒ 7s · roughly 30s–2m left')
  await clock.advance(1000)
  expect(await statusLine($, null)).toBe('◐ 8s · roughly 25s–2m left')
  // With one row to use, it goes after the existing text instead of under it.
  expect(await statusLine($, 'my status', 1)).toBe(
    'my status<reset> · ◐ 8s · roughly 25s–2m left',
  )
})

test('a drawing on screen is redrawn each second', async ($, on) => {
  const { clock } = world(on)
  await begin($)
  await prompt($)
  const ui = await $.ui.mount({
    plugin: 'time-left',
    component: 'AbovePrompt',
    surface: 'desktop',
    requestId: 'above-prompt',
    props: {
      hasSurvey: false,
      isCollapsed: false,
      isWorking: true,
      maxRows: 10,
      bodyColumns: 80,
      scroll: { offset: 0, bodyRows: 10 },
      view: {},
    },
  })

  await clock.advance(1000)
  expect((await ui.find({ type: 'Text' }))?.text).toBe('1s · roughly 35s–2m left')
  expect((await ui.find({ type: 'Svg' }))?.props.alt).toBe('Working')
  await clock.advance(1000)
  expect((await ui.find({ type: 'Text' }))?.text).toBe('2s · roughly 35s–2m left')
  await todos($, 'in_progress', 'pending')
  await clock.advance(1000)
  expect((await ui.find({ type: 'Svg' }))?.props.alt).toBe('About 2% done')
  await ui.unmount()
})

test('each estimate is scored against what really happened', async ($, on) => {
  const { clock, rows } = world(on)
  on('classic.Stop', () => ({}))
  await begin($)
  await prompt($)
  await todos($, 'in_progress', 'pending', 'pending')
  await clock.advance(MINUTE)
  await todos($, 'completed', 'in_progress', 'pending')
  await clock.advance(MINUTE)
  await todos($, 'completed', 'completed', 'in_progress')
  await clock.advance(MINUTE)
  await stop($)

  const scored = rows(ESTIMATES)
  expect(scored.map(row => row.basis)).toEqual(['guess', 'guess', 'tasks', 'tasks', 'tasks', 'tasks'])
  for (const row of scored) {
    expect(row.actual).toBe(3 * MINUTE - row.elapsed)
    // Every step took a minute, so once one is done the estimate is exact.
    if (row.basis === 'tasks') expect(row.mid).toBe(row.actual)
  }

  const origin = { kind: 'composer' } as const
  const presentation = { isFullscreen: false, columns: 80 }
  const { text } = await $.command.run({
    command: 'time-left-accuracy',
    args: '',
    origin,
    presentation,
  })
  expect(text).toContain('From the task list (1 prompt, 4 estimates)')
  expect(text).toContain('First guesses (1 prompt, 2 estimates)')
})

test('Esc stops the clock and records nothing', async ($, on) => {
  const { clock, rows } = world(on)
  drawText(on)
  await begin($)
  await prompt($)
  await clock.advance(5000)
  await $.turn.complete({
    turnId: 't1',
    reason: 'aborted',
    isAborted: true,
    answer: '',
    durationMs: 5000,
  })
  await clock.advance(MINUTE)

  expect(await statusLine($, null)).toBe('○ stopped after 5s')
  expect(rows(HISTORY)).toEqual([])
})

test('a Stop hook that sends Claude back to work does not end the prompt', async ($, on) => {
  const { clock, rows } = world(on)
  let isBlocking = true
  on('classic.Stop', () => (isBlocking ? { block: 'tests fail' } : {}))
  await begin($)
  await prompt($)
  await clock.advance(MINUTE)
  await stop($)
  expect(rows(HISTORY)).toEqual([])

  isBlocking = false
  await clock.advance(MINUTE)
  await stop($)
  expect(rows(HISTORY).map(row => row.durationMs)).toEqual([2 * MINUTE])
})

test('a message sent mid-turn does not restart the clock', async ($, on) => {
  const { clock, rows } = world(on)
  on('classic.Stop', () => ({}))
  await begin($)
  await prompt($)
  await clock.advance(MINUTE)
  await $.classic.UserPromptSubmit({ prompt: 'also do this' })
  await clock.advance(MINUTE)
  await stop($)

  expect(rows(HISTORY).map(row => row.durationMs)).toEqual([2 * MINUTE])
})

test('a prompt finished in another session at the same moment is kept', async ($, on) => {
  const { clock, files, rivals, rows } = world(on)
  on('classic.Stop', () => ({}))
  await begin($)
  await prompt($)
  await clock.advance(MINUTE)
  rivals.set(HISTORY, () =>
    files.set(HISTORY, { text: '{"run":"theirs"}\n', version: 7, mtimeMs: START }),
  )
  await stop($)

  expect(rivals.size).toBe(0)
  expect(rows(HISTORY).map(row => row.run)).toEqual(['theirs', `s1:${START}`])
})

test('the stats command skips damaged history lines', async ($, on) => {
  const row = {
    run: 'a',
    endedAt: '2025-12-31T00:00:00.000Z',
    durationMs: 2 * MINUTE,
    tools: 3,
    tasksDone: 1,
  }
  world(on, { [HISTORY]: `{"run":"cut o\n{"run":"theirs"}\n${JSON.stringify(row)}\n` })
  await begin($)
  const { text } = await $.command.run({
    command: 'time-left-stats',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  })

  expect(text).toContain('Claude worked 2m 00s on 1 prompt\n')
})

const QUIET = { options: { circle: false, showAfterSeconds: 10 } }

test('the settings hide the circle and quick prompts', QUIET, async ($, on) => {
  const { clock, rows } = world(on)
  on('classic.Stop', () => ({}))
  drawText(on)
  await begin($)
  await prompt($)
  await clock.advance(9000)
  expect(await statusLine($, 'my status')).toBe('my status')
  await clock.advance(1000)
  expect(await statusLine($, null)).toBe('10s · roughly 25s–2m left')

  await stop($)
  // The first estimate that counts is the first one that was on screen.
  expect(rows(ESTIMATES).map(row => row.elapsed)).toEqual([10_000])
})

test('session logs older than 30 days are removed, the history is not', async ($, on) => {
  const old = '/home/me/.claude/time-left/sessions/old.json'
  const { clock, files } = world(on, { [old]: '{}', [HISTORY]: '{"durationMs":1}\n' })
  await clock.advance(31 * 24 * 60 * MINUTE)
  await begin($)

  expect(files.has(old)).toBe(false)
  expect(files.has(HISTORY)).toBe(true)
})
