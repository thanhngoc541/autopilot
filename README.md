# Project Autopilot: a Claude plugin that works through your task list

Give Claude (or Codex, Gemini, Grok) a task list and let it work while you are away. Autopilot starts one Claude session per task, has it do that one task, runs your project's check, commits, and moves to the next. When your usage limit is reached it waits and carries on. When something needs your decision it writes it down and takes the next task.

It works in any project and can run two ways:

- **Runner:** in the background on your computer, using your signed-in `claude` CLI.
- **Claude Duet:** Anthropic's agent app works as a second worker from its own machine, so tasks keep moving while your computer is off.

Tiếng Việt: [docs/SETUP.vi.md](docs/SETUP.vi.md)

## Install (Claude Code)

You need Claude Code, git and Node 18 or newer.

```
/plugin marketplace add thanhngoc541/autopilot
/plugin install autopilot@autopilot
```

Start a new session (or `/reload-plugins`), open your project, and run `/autopilot:setup`.

## Other agents: Codex, Gemini CLI, Antigravity, Grok Build

The skills are plain [Agent Skills](https://agentskills.io), so they also work outside Claude Code. One command installs them, with Node 18 or newer:

```bash
npx github:thanhngoc541/autopilot
```

That puts the skills in `~/.agents/skills` (read by Codex, Gemini CLI and Grok Build) under names starting with `autopilot-`, and the scripts and guides next to them in `~/.agents/autopilot`.

| Option | Effect |
|---|---|
| `--project [DIR]` | install into `DIR/.agents/skills` instead, to commit with a repository |
| `--target gemini` | use `.gemini/skills` (Antigravity CLI's user-level folder) |
| `--target grok` | use `.grok/skills` (Grok Build's project-level folder) |
| `--dir PATH` | any other skills folder |
| `--uninstall` | remove what was installed |
| `--dry-run` | show what would be written |

Without `npx`: clone this repository and run `node install.mjs` with the same options.

Then start a new session and call a skill:

| Agent | How |
|---|---|
| Codex | `$autopilot-setup`, or `/skills` |
| Gemini CLI, Antigravity CLI | ask in words: "set up autopilot" |
| Grok Build | `/autopilot-setup` |

What differs from Claude Code:

- **Working in the session** (`autopilot-work`) is the same on every agent and needs no configuration.
- **The background runner** starts Claude Code by default. To have it start another agent, set `"agent": { "type": "codex" }` (or `gemini`, `antigravity`, `grok`, `custom`) and `"git": { "mode": "runner" }` in `.autopilot/config.json`. With `runner`, autopilot commits each finished task itself after its check passes, because those agents' sandboxes usually keep sessions out of git.
- **These runner presets are experimental.** Each starts the agent in its edit-only or project-sandboxed mode. Usage-limit messages of other agents may not be recognised, in which case a task goes on HOLD instead of waiting.

**How far this is tested:** the installer is covered by automated tests on Linux, macOS and Windows (valid skill files, no Claude-only syntax left, every referenced file present). The skills have been run by the author on Claude Code only; the commands for the other agents come from their documentation (December 2026). Reports from real use are welcome as issues.

Full details: [other-agents.md](plugins/autopilot/references/other-agents.md).

## Setup guide

`/autopilot:setup` walks you through this; here is what it does, so you know what you are agreeing to.

**1. Checklist.** It checks Node, the `claude` CLI, git and your working tree, and tells you how to fix what is missing.

**2. It looks at your project** and proposes: where your tasks are (a `ROADMAP.md`, a TODO file, GitHub issues), the command that proves a task is done (tests, lint, type check), and how to install dependencies.

**3. You choose:**

| Choice | Default | Notes |
|---|---|---|
| Where tasks come from | `- [ ]` checkboxes in `ROADMAP.md` | or one section of a file, a command of your own, or GitHub issues with a label |
| The check | none | strongly recommended: autopilot runs it after every task and sends the task back if it fails |
| Git | commit on the current branch, no push | use a dedicated branch if your main branch deploys by itself |
| Permission mode | `acceptEdits` + a list of allowed commands | setup tests whether your account can use `auto` and recommends it when it can; `bypassPermissions` only inside a disposable container |
| Review | off | a second, fresh session reads each finished task before it counts as done; one extra session per task |
| Routines | none | project commands to run between tasks: a health check, a data refresh |
| Limits | 20 sessions per run, 3 attempts per task, 90 minutes per session | start with 5 sessions |
| Never | nothing | what sessions must not touch: billing, migrations, production config |

**4. Dry run, then one trial.** It shows which tasks are ready and the exact instructions the first session will get, then runs one task in front of you. Only after one task has finished cleanly should you start the background runner.

**5. Claude Duet (optional).** See below.

Everything is stored in your project, in `.autopilot/`, and nothing leaves your machine except through your own `claude` CLI and git.

## Daily use

| Command | What it does |
|---|---|
| `/autopilot:setup` | Sets it up for this project, step by step (`/autopilot:setup duet` for Claude Duet) |
| `/autopilot:add-task` | Queues tasks, written so an unattended session can finish them |
| `/autopilot:start` | Runs it in the background (`--max 5`, `--task F-12`, `--once`) |
| `/autopilot:stop` | Stops it; `/autopilot:stop wake` ends a wait early |
| `/autopilot:status` | What it is doing, what is next, why it stopped |
| `/autopilot:needs` | What it is waiting on you for; answer and unblock |
| `/autopilot:report` | What got done, what failed and why, what to improve |
| `/autopilot:work` | This session does the next tasks itself (Duet mode) |
| `/autopilot:customize` | Changes any setting in conversation |
| `/autopilot:help` | Overview and the best next step |

A task is one checkbox:

```markdown
## Tasks for autopilot
- [ ] F-12 Add CSV export to the orders page (sonnet)
  Button next to "Filter", exports the rows currently shown.
  Follow the customers export (src/customers/export.ts).
  Done when: `pnpm test orders` passes with a new test for the export.
- [ ] Decide the new pricing tiers (human)
- [ ] F-13 Check the layout on a real iPhone (local)
```

Tags: `(opus)` `(sonnet)` `(haiku)` `(fable)` pick the model, `(human)` leaves the task for you, `(local)` keeps it off Duet workers, `(review)` / `(noreview)` turn the independent review on or off for one task. How to write tasks that finish: [task-writing.md](plugins/autopilot/references/task-writing.md).

## How a run goes

1. Autopilot picks the first ready task and starts a headless session with that task, your rules and your project's instructions.
2. The session works, runs the check, commits, and ends with `AUTOPILOT DONE`, `BLOCKED` or `GATE`.
3. On DONE autopilot runs the check itself. A failure sends the task back with the output attached.
4. With review on, a second session that did not write the change reads the diff. If it asks for changes, the task goes back with its numbered points; after two rounds the task is accepted and you are told to look.
5. BLOCKED or GATE: the session left a note for you (`/autopilot:needs`); autopilot moves on.
6. No result three times in a row: the task goes on HOLD and autopilot stops, so a bad task cannot burn your usage.
7. Usage limit: it waits until the reset time, checks now and then whether Claude answers again, and resumes.

It stops when no task is left, the session cap is reached, a task is on HOLD, or you stop it. It is safe to stop at any time: the state is your task list and git.

## Review and routines

**Review** answers the weak point of any unattended run: a session grading its own work. Turn it on with `/autopilot:customize review every task` (or only tasks tagged `(review)`). The reviewer is a fresh session with a different job: it gets the task and the diff, may run the check, and reports; it does not edit. A stronger model for reviews than for builds is a good trade (`review.model`).

**Routines** are your project's own commands, run between tasks on an interval, with no model and no usage:

```json
"routines": [{ "name": "health", "command": "npm run health-check", "every_hours": 6, "on_fail": "need" }]
```

A failing routine with `on_fail: need` shows up in `/autopilot:needs`. Routines run while the runner is working, not on a clock of their own.

## Claude Duet

[Claude Duet](https://claude.com/product/claude-duet) is Anthropic's agent app (iOS, Android, claude.ai). It has its own virtual machine and keeps working when you close the app. It cannot start `claude -p` sessions (its CLI is not signed in, and it should stay that way), so in Duet mode the Duet session is the worker and follows the same loop by hand.

Setup, once, on your computer:

1. `/autopilot:setup duet`. It checks the requirements, turns on claims, copies the script and the guide into `.autopilot/` (`autopilot vendor`) and has you commit and push them. Duet only sees what is in the repository.
2. Tag tasks that need your computer with `(local)`.
3. In the Claude Duet app, send:

   ```
   Work as an autopilot worker on https://github.com/<owner>/<repo>.
   Clone it, read .autopilot/DUET.md and follow it exactly: one task at a time,
   claim before you start, run the check, commit, finish, push.
   My worker nickname is duet-<name>. Do at most 5 tasks, then stop and tell me
   what you finished, with the commits, and what is waiting for my decision.
   ```

Good to know:

- **Several workers.** With claims on, the runner on your computer and one or more Duet workers can share a repository: a claim is a small ref on the remote, and a second worker's attempt to create it is rejected. `autopilot claims` shows who holds what.
- **Usage.** Duet draws on the same usage limits as the rest of your Claude plan.
- **Repository access.** Anthropic's Duet page does not describe how Duet connects to a private repository. The first Duet run is the test: if the clone or push fails, connect GitHub in Duet's connected apps and try again.
- **Availability.** Pro, Max, Ultra and Team plans; not available in the EEA, the UK or Switzerland (December 2026).

Full guide, including what to do when blocked or when a session ends mid-task: [duet.md](plugins/autopilot/references/duet.md).

## Customize

`/autopilot:customize` changes anything in conversation: "use sonnet by default", "push to the autopilot branch", "at most 10 sessions a day", "never touch the migrations folder", "review every task with opus", "run the health check every 6 hours", "notify me on Slack when something needs me". Settings live in `.autopilot/config.json`; longer guidance for sessions goes in `.autopilot/instructions.md`. All settings: [config.md](plugins/autopilot/references/config.md).

Some things are fixed: every session is told to do only its task, never deploy, publish, spend money, sign in to accounts or print secrets, never force-push or delete branches, and never claim a result it did not check.

Autopilot uses one account, the one your `claude` CLI is signed in to, and waits when its limit is reached. It does not rotate between accounts to get past a limit.

## Without the plugin

The script has no dependencies and also runs on its own:

```bash
node plugins/autopilot/scripts/autopilot.mjs help
```

## Make my dream come true ✨

I build these plugins in my free time and they are free for everyone. If this one saves you time, you can help make my dream come true. Pick your rank:

| Rank | Gift | What it means |
|---|---|---|
| 🥉 Bronze | [$1](https://paypal.me/claudePlugin/1USD) | "Thanks, it works." |
| 🥈 Silver | [$10](https://paypal.me/claudePlugin/10USD) | "It worked while I slept." |
| 🥇 Gold | [$100](https://paypal.me/claudePlugin/100USD) | "It shipped my roadmap." |
| 💠 Platinum | [$1,000](https://paypal.me/claudePlugin/1000USD) | "My whole team runs it." |
| 💎 Diamond | [$10,000](https://paypal.me/claudePlugin/10000USD) | "It changed how we work." |
| 👑 Legend | [$100,000](https://paypal.me/claudePlugin) | "Name a feature after me." |
| 🌌 Dream Maker | [$10,000,000,000](https://paypal.me/claudePlugin) | The dream comes true. |

Every rank gets the same plugin and the same support: the ranks are a thank-you, not a paywall. Issues and pull requests are welcome too, and they are free.

Also by the same author: [BA Assistant](https://github.com/thanhngoc541/ba-assistant), a plugin for business analysts.

## License

[MIT](LICENSE)
