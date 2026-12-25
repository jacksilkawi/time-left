export type TaskStatus = 'pending' | 'in_progress' | 'completed'

/** Task id to status. Task titles are never kept. */
export type Tasks = Record<string, TaskStatus>

export type ToolCall = {
  at: number
  tool: string
  ok: boolean
  ms: number | null
  isSubagent: boolean
}

/** Time left, in milliseconds. The range aims to hold the truth 80% of the time. */
export type Estimate = {
  /** This prompt's own steps, past prompts, or built-in guesses while both are too few. */
  basis: 'tasks' | 'history' | 'guess'
  low: number
  mid: number
  high: number
}

/** An estimate as it stood `elapsed` milliseconds into the run. */
export type Sample = Estimate & { elapsed: number }

/** A prompt that was submitted and whose turn has not started yet. */
export type Waiting = { startedAt: number; promptChars: number }

/** One prompt, from its submission to the end of its turn. */
export type Run = {
  sessionId: string
  turnId: string
  startedAt: number
  promptChars: number
  endedAt: number | null
  outcome: 'done' | 'stopped' | null
  tools: ToolCall[]
  tasks: Tasks
  /** When this run first touched the task list; null while it has not. */
  listedAt: number | null
  /** When each task was finished in this run, oldest first. */
  finishedAt: number[]
  samples: Sample[]
}

declare module 'claude-code' {
  interface PluginState {
    'time-left': { run: Run | null; waiting: Waiting | null }
  }
}
