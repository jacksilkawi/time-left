# Time Left

**Know how long Claude will take.** Time Left is a plugin for Claude Code that shows how long Claude has been working on your prompt, how many steps are done, and roughly how long is left. You can tell whether to wait or go and get a coffee.

![Four moments of one 26-minute prompt: a rough first guess, two later estimates with a circle that fills, and a green check when done](docs/preview.svg)

- **Live.** It updates every second, with an estimate from the start.
- **Honest.** It shows a range, says `roughly` when it is guessing, and checks its estimates against what really happened.
- **Private.** Everything stays on your computer. No account, no tracking, no network calls.
- **Free and open source.**

## Install

You need Claude Code 2.1.355 or later, and [Git](https://git-scm.com/downloads).

**In the desktop app:** click **+** next to the prompt box, then **Plugins**, then **Add marketplace**. Enter `jacksilkawi/time-left`, then add the plugin.

**In a terminal session**, type this at the Claude Code prompt:

```
/plugin install time-left --marketplace jacksilkawi/time-left
```

A chat that was already open may need one more step: send `/reload-plugins` in it.

Then send any prompt. In the desktop app and VS Code the line sits above the prompt box. In the terminal it is in the status line, under your own status line if you have one, with a small character in place of the circle.

## Commands

| Command | Shows |
| --- | --- |
| `/time-left-stats` | how long Claude has worked for you, this week and in total |
| `/time-left-accuracy` | how often the real time landed in the range, the typical miss, and whether estimates lean long or short |

## Settings

| Setting | Does | Default |
| --- | --- | --- |
| Show the circle | draws the progress circle beside the time | on |
| Hide on quick prompts | shows the line only once a prompt has run this many seconds | 0, right away |

In the terminal, change them in `/config`.

## How it estimates

| When | Estimate |
| --- | --- |
| Claude keeps a task list | average time per finished task × tasks left, counting the time already spent on the current one |
| The same, before the first task finishes | the usual task time from your past prompts, or 90 seconds per task until 3 past prompts had tasks |
| No task list | how much longer past prompts took, using only those that ran at least as long as this one has |
| The same, with fewer than 5 such prompts | mixes in a built-in guess based on how long this prompt has run |

Every estimate is a range that aims to hold the real time about 80% of the time. The range usually narrows as tasks finish, and grows again if one overruns. It assumes tasks are of similar size, and it does not include the final answer Claude writes after the last task.

Estimates that rest on a built-in guess say `roughly`. They are wide and can be far off. As you finish prompts, your own history takes over.

The circle shows the time spent as a share of the time expected. It turns instead while there is nothing to measure by: no task list, and fewer than 5 past prompts to compare with.

Prompts you stop with Esc, or that end in an API error, are not recorded, because how long they would have taken is unknown.

## Privacy

The plugin runs inside Claude Code. It makes no network calls, starts no other programs, and changes no settings.

It sees each prompt and tool call as it happens, and keeps only times, counts and tool names. **It never stores prompt text, task titles, or what tools were given or returned.**

Its files are in `~/.claude/time-left/`, or in `time-left` under `CLAUDE_CONFIG_DIR` if you set that:

| File | Holds | Kept |
| --- | --- | --- |
| `history.jsonl` | per prompt: session ID, start and end time, duration, prompt length, tool count, tasks done and total | newest 10,000 prompts |
| `estimates.jsonl` | each scored estimate beside the actual time, one per 30 seconds | newest 10,000 estimates |
| `sessions/<id>.json` | the latest prompt of a session: start time, prompt length, each tool's name and time, task progress | 30 days |

Delete the folder at any time to start over.

## If something is wrong

- **Nothing shows.** Send `/reload-plugins`, then a new prompt. If that does not help, restart Claude Code.
- **It never shows steps.** Claude keeps a task list mostly for longer work. Ask it to "keep a task list", and steps and better estimates appear.
- **The install fails.** Check that `git --version` works in a new terminal window.
- **Anything else.** [Open an issue](https://github.com/jacksilkawi/time-left/issues) and say what you saw, and whether you use the desktop app, VS Code or the terminal.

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

The [changelog](CHANGELOG.md) lists what changed in each version. Time Left is an independent project, not made by Anthropic.

## License

[MIT](LICENSE)
