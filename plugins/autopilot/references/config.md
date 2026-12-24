# Configuration and customization

Everything lives in the project, in `.autopilot/`:

| File | What it is | In git? |
|---|---|---|
| `config.json` | the settings below (only what differs from the defaults needs to be there) | yes |
| `instructions.md` | the project's own instructions, added to every autopilot session | yes |
| `needs.jsonl` | things waiting for the owner (append-only) | yes |
| `bin/autopilot.mjs`, `DUET.md` | copy of the script and guide for cloud sessions (`autopilot vendor`) | yes |
| `logs/` | state, status, session logs, the background log | no (ignored) |

## Settings

### `tasks`: where the work comes from

| Key | Default | Meaning |
|---|---|---|
| `source` | `markdown` | `markdown`, `command` or `github` |
| `file` | `ROADMAP.md` | Markdown file with `- [ ]` checkboxes |
| `section` | `""` | only checkboxes under the heading that starts with this text |
| `command` | `""` | `source: command`: a shell command that prints a JSON array of `{ "key", "title", "details"?, "model"? }`, in priority order |
| `done_command` | `""` | `source: command`: run when a task is done; `{key}` is replaced |
| `github_label` | `autopilot` | `source: github`: open issues with this label are the tasks |
| `github_on_done` | `none` | `none`, `close` (close the issue) or `label` (swap the label for `autopilot-done`) |

Tags inside a task's text: `(opus)`, `(sonnet)`, `(haiku)`, `(fable)` or `(model:<id>)` pick the model for that task; `(human)` or `(skip)` leaves it for a person; `(local)` keeps it away from cloud (Duet) sessions. A task's key is a leading id (`F-12 …`, `[api-3] …`, `#42 …`) or, without one, a short hash of its text. Indented lines under a checkbox are passed to the session as details.

### `claude`: how sessions are started

| Key | Default | Meaning |
|---|---|---|
| `command` | `claude` | the CLI; an array such as `["node", "wrapper.mjs"]` also works |
| `permission_mode` | `acceptEdits` | see "Permission modes" |
| `model` | `""` | default model for every session (`""` = the CLI's default) |
| `allowed_tools` | `[]` | passed as `--allowedTools`, e.g. `["Bash(npm test:*)", "Bash(git commit:*)"]` |
| `extra_args` | `[]` | any other CLI arguments |

### `agent`: which CLI runs the sessions

| Key | Default | Meaning |
|---|---|---|
| `type` | `claude` | `claude`, `codex`, `gemini`, `antigravity`, `grok` or `custom`. Only `claude` is tested by the author; the others are presets from each tool's documentation. See `other-agents.md` |
| `command` | `""` | replaces the preset's command; a string or an array. Required for `custom` |
| `args` | `[]` | replaces the preset's arguments; `{prompt}` marks where the task goes |
| `prompt` | `""` | `stdin` or `arg`: how the task is handed over (`""` = the preset's way) |
| `model`, `model_flag` | `""` | default model for this agent and the flag that takes it |

With any type other than `claude`, the `claude` block above is not used, and `git.mode` should be `runner`.

### `limits`

| Key | Default | Meaning |
|---|---|---|
| `max_sessions` | 20 | sessions per run, then autopilot stops |
| `max_sessions_per_day` | 0 | daily cap for the runner; 0 = none |
| `max_attempts` | 3 | sessions without a result before the task goes on HOLD |
| `session_timeout_min` | 90 | a longer session is ended and counts as an attempt |
| `limit_wait_min` | 30 | wait when a usage-limit message has no readable reset time |
| `probe_min` | 15 | while waiting, ask Claude one word every N minutes and resume when it answers; 0 = just wait |
| `blocked_retry_hours` | 24 | a blocked task with no open need is tried again after this long |

### `git`, `verify`, `claims` and the rest

| Key | Default | Meaning |
|---|---|---|
| `git.mode` | `commit` | `commit`: each session commits its own work. `runner`: sessions leave changes in the working tree and autopilot commits them (`git add -A`) after the check and review pass; for agents whose sandbox keeps sessions out of git. `none`: nothing is committed |
| `git.push` | `false` | whether sessions push (never with force) |
| `git.branch` | `""` | the branch to work on (`""` = whatever is checked out) |
| `verify.command` | `""` | the project's check (tests, lint, type check, build). Autopilot runs it after every DONE; a failure sends the task back with the output |
| `verify.timeout_min` | 20 | |
| `setup_command` | `""` | installs dependencies in a fresh clone (used by Duet sessions) |
| `claims.mode` | `off` | `refs` or `branches` when several workers share the repository |
| `claims.ttl_hours` | 12 | an older claim can be taken over |
| `claims.remote` | `origin` | |
| `review.mode` | `off` | `all`: a fresh session reviews every finished task before it counts as done. `tagged`: only tasks tagged `(review)`. See "Review" |
| `review.model` | `""` | model for review sessions (`""` = the default). A strong model here is worth it: reviews are short |
| `review.max_rounds` | 2 | how many times a task can be sent back by the reviewer before it is accepted and the owner is told |
| `routines` | `[]` | project commands run on a schedule, without a model. See "Routines" |
| `rules` | `[]` | extra rules, one sentence each, added to every session |
| `never` | `[]` | things sessions must never do, e.g. `"touch the billing module"` |
| `notify.desktop` | `false` | macOS notification when a task needs you, on HOLD and when a run ends |
| `notify.command` | `""` | a command run on those events with `AUTOPILOT_EVENT` and `AUTOPILOT_MESSAGE` set (post to a chat, send a push) |
| `keep_awake` | `true` | macOS: keep the computer awake while the runner works (closing the lid still sleeps) |
| `language` | `""` | language for notes to the owner, e.g. `Vietnamese` |

## Permission modes

Headless sessions cannot ask anyone for permission, so what they may do is decided up front.

| Mode | Behaviour | Use when |
|---|---|---|
| `acceptEdits` (default) | file edits are allowed; a shell command runs only if `allowed_tools` (or the project's own permission settings) allows it, otherwise it is refused and the session works around it or blocks | you want a tight list of allowed commands |
| `auto` | an automatic check decides per action | your plan offers auto mode; the least setup for normal development work |
| `bypassPermissions` | nothing is checked | only inside a disposable container or VM with no credentials. Not on a personal computer |

With `acceptEdits`, allow at least the commands the rules ask for: the check (`Bash(npm test:*)`), git (`Bash(git status:*)`, `Bash(git diff:*)`, `Bash(git log:*)`, `Bash(git add:*)`, `Bash(git commit:*)`, plus `Bash(git push:*)` when pushing) and the autopilot script itself (`Bash(node:*)`, or its exact path).

Which mode to choose: `autopilot doctor --probe-auto` starts one tiny session in auto mode and reports whether this account can use it. If it can, `auto` is the better choice for real projects: with `acceptEdits`, any command outside `allowed_tools` is refused and the session often ends BLOCKED. If it cannot, use `acceptEdits` and build the allow-list from the project's real commands.

## Review

With `review.mode` on, a task that says DONE and passes the check is then read by a second, fresh session that did not write it. The reviewer gets the task, the diff since the task started and the project's instructions; it may run the check and read files, and is told to change nothing.

- **REVIEW-OK:** the task is done.
- **REVIEW-CHANGES:** the task is reopened (its box is unticked) and the next session gets the reviewer's numbered points, with the earlier work still in the repository.
- After `review.max_rounds` rounds that still ask for changes, the task is accepted as it is and a need is left for the owner to look at it. Autopilot does not loop forever on a disagreement.
- A reviewer that ends without a verdict does not block the task: it is accepted on its check, and the log says so.

Per task: `(review)` forces a review when the mode is `tagged`; `(noreview)` skips it when the mode is `all` (typo fixes, docs).

Cost: every reviewed task uses at least one extra session, and review sessions count toward `max_sessions`. Reviews run in the runner only: a task finished by a Duet worker with `finish` is not reviewed.

## Routines

A routine is a command of your project that autopilot runs every so often between tasks: a health check, a data refresh, a report. No model is involved and no usage is spent.

```json
"routines": [
  { "name": "health", "command": "npm run health-check", "every_hours": 6, "on_fail": "need" },
  { "name": "refresh-data", "command": "node tools/refresh.mjs", "every_hours": 24, "timeout_min": 15 }
]
```

- `every_hours`: the least time between two runs. Routines run only while the runner is working, at the start of a run and between tasks, so this is "no more often than", not a clock.
- `on_fail`: `log` (default) records the failure in `sessions.jsonl`; `need` also leaves one item for the owner (not repeated while it is open) and sends a notification.
- `autopilot routines` lists them with the last result; `autopilot routine <name>` runs one now.

A routine runs with your own shell permissions, exactly like `verify.command`: put only commands you would run yourself.

## What cannot be customized away

Whatever `rules`, `never` or `instructions.md` say, every session is told to: do only its task; never deploy, publish, spend money, sign in to accounts or print secrets; never force-push, hard-reset or delete branches; never claim a result it did not check; and leave a need when only the owner can decide. `instructions.md` can add to these and make them stricter. If a project really needs a session to do one of them (say, deploy to a staging server), make it a task for a person, or wrap it in a script the owner reviews and allow only that script.

Autopilot has one account: the one the `claude` CLI is signed in to. It waits when that account's usage limit is reached. It does not switch between accounts to get past a limit.

## Control files (in `.autopilot/logs/`)

| File | Meaning |
|---|---|
| `STOPPED` | the owner stopped autopilot (`autopilot stop`) |
| `HOLD` | a task used up its attempts; look at it, then `autopilot resume <KEY>` |
| `WAKE` | create it (`autopilot wake`) to end a wait now |
| `status.json`, `state.json`, `sessions.jsonl`, `sessions/*.log`, `autopilot.out` | what it is doing, what it remembers, one line per session, each session's full output, the background log |
