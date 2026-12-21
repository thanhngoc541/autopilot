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
| `git.mode` | `commit` | `commit`: each session commits its own work. `none`: sessions leave changes uncommitted |
| `git.push` | `false` | whether sessions push (never with force) |
| `git.branch` | `""` | the branch to work on (`""` = whatever is checked out) |
| `verify.command` | `""` | the project's check (tests, lint, type check, build). Autopilot runs it after every DONE; a failure sends the task back with the output |
| `verify.timeout_min` | 20 | |
| `setup_command` | `""` | installs dependencies in a fresh clone (used by Duet sessions) |
| `claims.mode` | `off` | `refs` or `branches` when several workers share the repository |
| `claims.ttl_hours` | 12 | an older claim can be taken over |
| `claims.remote` | `origin` | |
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
