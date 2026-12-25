import type { Run, Tasks, TaskStatus, ToolCall, Waiting } from '../types'

/** The desktop app's own task list tool, used there in place of TaskCreate. */
const PLAN_TOOL = 'mcp__ccd_turn__update_plan'

/** A tool call as its hook reports it. */
export type ToolResult = Omit<ToolCall, 'at'> & { input: unknown; response: unknown }

type TaskInput = {
  todos?: { status: TaskStatus }[]
  items?: { status: TaskStatus }[]
  taskId?: string
  status?: TaskStatus | 'deleted'
  advance?: boolean
  done?: number[]
  start?: number
}

type TaskResponse = { success?: boolean; task?: { id?: string } }

export const startRun = (
  previous: Run | null,
  sessionId: string,
  turnId: string,
  { startedAt, promptChars }: Waiting,
): Run => ({
  sessionId,
  turnId,
  startedAt,
  promptChars,
  endedAt: null,
  outcome: null,
  tools: [],
  // Unfinished tasks outlive a prompt, so "continue" still knows the total.
  tasks: Object.fromEntries(
    Object.entries(previous?.sessionId === sessionId ? previous.tasks : {}).filter(
      ([, status]) => status !== 'completed',
    ),
  ),
  listedAt: null,
  finishedAt: [],
  samples: [],
})

const listed = (items: { status: TaskStatus }[]): Tasks =>
  Object.fromEntries(items.map((item, index) => [String(index + 1), item.status]))

const planned = (tasks: Tasks, input: TaskInput): Tasks => {
  if (input.items) {
    return listed(input.items)
  }

  const next = { ...tasks }
  const ids = Object.keys(next)

  if (input.advance) {
    for (const id of ids) {
      if (next[id] === 'in_progress') next[id] = 'completed'
    }
    const following = ids.find(id => next[id] === 'pending')
    if (following) next[following] = 'in_progress'
  }
  for (const id of input.done ?? []) {
    if (next[id]) next[id] = 'completed'
  }
  if (input.start && next[input.start]) {
    next[input.start] = 'in_progress'
  }

  return next
}

/** The task list after a tool call, or null when the call did not change it. */
const nextTasks = (tasks: Tasks, call: ToolResult): Tasks | null => {
  const input = (call.input ?? {}) as TaskInput
  const response = (call.response ?? {}) as TaskResponse

  if (call.tool === 'TodoWrite') {
    return input.todos ? listed(input.todos) : null
  }
  if (call.tool === 'TaskCreate') {
    return response.task?.id ? { ...tasks, [response.task.id]: 'pending' } : null
  }
  if (call.tool === 'TaskUpdate') {
    if (!input.taskId || !input.status || response.success === false) return null
    if (input.status !== 'deleted') return { ...tasks, [input.taskId]: input.status }
    const { [input.taskId]: _deleted, ...rest } = tasks
    return rest
  }

  return call.tool === PLAN_TOOL ? planned(tasks, input) : null
}

const countDone = (tasks: Tasks) =>
  Object.values(tasks).filter(status => status === 'completed').length

/** Logs a tool call and applies whatever it did to the task list. */
export const withTool = (run: Run, call: ToolResult, at: number): Run => {
  const { tool, ok, ms, isSubagent } = call
  const logged = { ...run, tools: [...run.tools, { at, tool, ok, ms, isSubagent }] }
  // A subagent keeps a list of its own, which says nothing about this one.
  const tasks = ok && !isSubagent ? nextTasks(run.tasks, call) : null

  if (tasks === null) {
    return logged
  }
  if (run.listedAt === null) {
    // Tasks already finished as the list appears have no known duration.
    return { ...logged, tasks, listedAt: at }
  }

  const finished = Math.max(0, countDone(tasks) - countDone(run.tasks))

  return {
    ...logged,
    tasks,
    finishedAt: [...run.finishedAt, ...Array<number>(finished).fill(at)],
  }
}

export const endRun = (run: Run, endedAt: number, outcome: 'done' | 'stopped'): Run => {
  // The desktop app checks its last step off itself when a turn ends normally.
  const isPlan = run.tools.some(call => call.tool === PLAN_TOOL)
  const tasks = outcome === 'done' && isPlan ? planned(run.tasks, { advance: true }) : run.tasks

  return { ...run, tasks, endedAt, outcome }
}

/** Steps done and in total, or null when this run has no task list. */
export const progress = (run: Run): { done: number; total: number } | null => {
  const total = Object.keys(run.tasks).length

  return run.listedAt === null || total === 0 ? null : { done: countDone(run.tasks), total }
}
