# Time Left

A Claude Code plugin that shows how long Claude has been working on your prompt, how many steps are done, and roughly how long is left:

```
3m 12s · 4/9 steps · 3m–6m left
```

The line updates every second. In the terminal it is in the status line, under your own status line if you have one. The desktop app and VS Code have no status line, so there it sits above the prompt box.

It then checks each estimate against what really happened, so you can see how far to trust it.

## Install

Needs Claude Code 2.1.355 or later. The two commands below also need [Git](https://git-scm.com/downloads).

In a terminal session, type this at the Claude Code prompt:

```
/plugin install time-left --marketplace jacksilkawi/time-left
```

Or run this in your shell:

```
claude plugin install time-left --marketplace jacksilkawi/time-left
```

In the desktop app, click **+** next to the prompt box, then **Plugins**, then **Add marketplace**. Enter `jacksilkawi/time-left`, then add the plugin.

## How it estimates

| When | Estimate | Needs |
| --- | --- | --- |
| Claude keeps a task list | average time per finished task × tasks left | 2 finished tasks |
| No task list | how much longer past prompts took, using only those that ran at least as long as this one has | 5 such prompts |

Both show a range meant to hold the real time about 80% of the time. With too little data it says `estimating...`, so expect to see that for your first few prompts.

The average assumes tasks are of similar size, and it does not include the final answer Claude writes after the last task.

## Check the estimates

`/time-left-accuracy` shows how often the real time landed in the range, the typical miss, and whether estimates lean long or short. One estimate per 30 seconds is scored, when the prompt finishes.

Prompts you stop with Esc, or that end in an API error, are not recorded, because how long they would have taken is unknown.

## What it reads and stores

The plugin runs inside Claude Code. It makes no network calls, starts no other programs, and changes no settings.

It sees each prompt and tool call as it happens, and keeps only times, counts and tool names. **It never stores prompt text, task titles, or what tools were given or returned.**

Its files are in `~/.claude/time-left/`, or in `time-left` under `CLAUDE_CONFIG_DIR` if you set that:

| File | Holds | Kept |
| --- | --- | --- |
| `history.jsonl` | per prompt: session ID, end time, duration, prompt length, tool count, tasks done and total | newest 10,000 prompts |
| `estimates.jsonl` | each scored estimate beside the actual time | newest 10,000 estimates |
| `sessions/<id>.json` | the latest prompt of a session: start time, prompt length, each tool's name and time, task progress | 30 days |

## Uninstall

```
claude plugin uninstall time-left@jacksilkawi
```

Your history stays until you delete the `~/.claude/time-left` folder.

## Develop

From a copy of this repository, load the plugin for one session with `claude --plugin-dir .`, and check changes with:

```
claude plugin test .
claude plugin validate .
```

## License

[MIT](LICENSE)
