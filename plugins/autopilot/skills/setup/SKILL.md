---
name: setup
description: Set up Project Autopilot in the current project, step by step - check what is installed, choose where tasks come from (a Markdown roadmap, a command, GitHub issues), the check that proves a task is done, git behaviour, permission mode and limits, then do a dry run and one trial session. Also sets up Claude Duet (the cloud worker) on request. Use when the user says "set up autopilot", "autopilot for this project", "make Claude work through my roadmap unattended", "set up Duet", or when another autopilot skill reports that the project is not set up.
argument-hint: "[check | duet]"
---

# Set up Project Autopilot

Input: `$ARGUMENTS` (`check` = only the checklist; `duet` = only the Claude Duet part; empty = everything).

`AP` means: `node "${CLAUDE_PLUGIN_ROOT}/scripts/autopilot.mjs"`, run from the project folder. It needs Node 18 or newer.

Read `${CLAUDE_PLUGIN_ROOT}/references/config.md` (every setting, the permission modes, what cannot be customized) before asking anything.

Go through the steps in order. Ask one group of questions at a time, with your recommendation first, using the question tool when it is available. Explain each choice in one line of plain language: the owner may not know what a permission mode is.

## 0. Which agent is this?

If this session is not Claude Code (the skill was installed with `install.mjs` for Codex, Gemini CLI, Antigravity or Grok Build), read `${CLAUDE_PLUGIN_ROOT}/references/other-agents.md` first. Then, in step 3, ask which agent the background runner should start (`agent.type`; default `claude`), set `git.mode` to `runner` for any other agent, and skip the permission-mode step: it applies to Claude Code only. On Claude Code, mention once that the runner can also start another agent (`agent.type`) and move on.

## 1. Checklist

Run `AP doctor` and show the result as a checklist, with the fix for anything missing:

```
✅ Node 22
✅ claude CLI 2.1          (needed by the runner on this computer; Duet does not need it)
✅ git repository
⚠️ no check command found  → autopilot cannot prove a task is done; set one in step 3
❌ not set up yet           → this guide
```

- Node missing or older than 18: `brew install node` (macOS), `winget install OpenJS.NodeJS.LTS` (Windows), or nodejs.org.
- `claude` CLI missing: the runner cannot start sessions. Install Claude Code and sign in (`claude` once in a terminal). Never ask for a token or password in chat.
- Not a git repository: autopilot works without git (`git.mode: none`), but then nothing is committed and Duet cannot be used. Offer `git init`.
- Uncommitted changes in the working tree: tell the owner. Sessions share this folder, so unfinished manual work may get mixed into autopilot's commits. Recommend committing or stashing first (the owner does it, not you, unless asked).

With `check`, stop here.

## 2. Look at the project

Before asking, find out what you can, and propose it:

- **Tasks:** is there a `ROADMAP.md`, `TODO.md`, `docs/ROADMAP.md`, a `tasks/` folder, checkboxes in the README, or GitHub issues? Count the open items.
- **Check command:** from `package.json` scripts, `Makefile`, `pyproject.toml`, CI workflows, CLAUDE.md. Prefer one command that is fast and fails loudly (tests + type check + lint). Run it once now: a check that already fails would send every task back.
- **Install command** for a fresh clone (`npm ci`, `pnpm install --frozen-lockfile`, `pip install -e .`).
- **Conventions:** read CLAUDE.md and the last ten commit messages; note the branch model and anything sessions must respect.

## 3. Choices

Run `AP init` (writes `.autopilot/config.json` with the defaults and ignores `.autopilot/logs/`), then settle each of these and write only the non-default values into the config:

1. **Where tasks come from** (`tasks`). Markdown file and section; or a command; or GitHub issues with a label. If there is no task list yet, create `ROADMAP.md` with a "## Tasks for autopilot" section and offer `/autopilot:add-task` to fill it.
2. **The check** (`verify.command`). Strongly recommended. Without it a session's own word is the only proof.
3. **Git** (`git.mode`, `git.push`, `git.branch`). Default: commit on the current branch, do not push. Recommend a dedicated branch (for example `autopilot`) when the main branch deploys automatically. Pushing must be the owner's explicit choice; it is required for Duet.
4. **Permission mode** (`claude.permission_mode`, `claude.allowed_tools`). Explain the three options from `config.md`. Find out instead of guessing: tell the owner you are about to start one tiny session to test auto mode, then run `AP doctor --probe-auto` and read the `auto-mode` check. If it is ok, recommend `auto`. If not, say what it answered, and use `acceptEdits` with an allow-list you build from the project's real commands (the check, the package manager's test/lint/build scripts, git status/diff/log/add/commit, the autopilot script); with this mode any command outside the list is refused, so the list must cover what tasks really run. Offer `bypassPermissions` only if the owner says the project runs in a disposable container or VM, and say why it is unsafe elsewhere.
5. **Review** (`review.mode`, `review.model`). Explain in one line: a second, fresh session reads each finished task before it counts as done, at the cost of one extra session per task. Recommend `all` for projects where a wrong change is expensive or tests are thin, `tagged` to review only tasks marked `(review)`, `off` for a trial. Suggest a strong model for `review.model` when builds use a cheaper one.
6. **Routines** (`routines`). Ask whether the project has commands worth running regularly between tasks (a health check, a data refresh, a report script). Add only commands the owner names or confirms, with `every_hours` and whether a failure should leave a need. Test each once with `AP routine <name>`.
7. **Limits** (`limits.max_sessions`, `max_sessions_per_day`, `session_timeout_min`). Start small: 5 sessions for the first real run.
8. **Never** (`never`) and **rules** (`rules`): ask what sessions must not touch (production config, billing, migrations, a folder owned by someone else). Put longer guidance in `.autopilot/instructions.md`.
9. **Notifications** (`notify.desktop`, `notify.command`) and **language** for notes to the owner.

Then `AP doctor` again: the config must be valid and at least one task ready.

## 4. Dry run, then one trial session

1. `AP plan`: show which tasks are ready, in order, and which are skipped and why.
2. `AP plan --prompt`: show the owner the exact instructions the first session will get. This is the moment to catch a missing rule.
3. Ask before spending usage, then `AP run --once` in the foreground and watch it. Afterwards show: the result line, what changed (`git log -1 --stat` or `git status`), the session log path, and whether the check passed.
4. If the trial failed, fix the cause (usually a missing permission in `allowed_tools`, a failing check, or a vague task) and try once more. Do not start the background runner on a setup that has not finished one task.

## 5. Claude Duet (optional; with `duet`, only this)

Claude Duet is Anthropic's agent app with its own virtual machine; it can be a second worker that keeps going while this computer is off. Read `${CLAUDE_PLUGIN_ROOT}/references/duet.md` section 0 and do it with the owner:

1. Requirements: the project is on a remote Duet can reach, `git.push` is true (or the owner accepts work arriving on `autopilot/<worker>` branches), and `verify.command` and `setup_command` are set.
2. `claims.mode`: set `refs` when the runner or another Duet may work at the same time. Test it now: `AP claim setup-test`, `AP claims`, `AP release setup-test`. If the remote refuses custom refs, use `branches`.
3. `AP vendor`, then commit `.autopilot/config.json`, `.autopilot/bin/autopilot.mjs`, `.autopilot/DUET.md` (and `instructions.md`, `needs.jsonl` if present). Ask before pushing.
4. Offer to add three lines to CLAUDE.md pointing cloud workers at `.autopilot/DUET.md`. Show the lines first.
5. Tag tasks that need this computer with `(local)`.
6. Give the owner the starter message from `duet.md` section 0 with the repository URL, a worker nickname (never an email) and a task cap filled in, ready to paste into the Claude Duet app. Say plainly that how Duet reaches a private repository is not described in Anthropic's public page, so the first Duet run is the test.

## 6. Finish

Summarise in a few lines: where tasks come from, the check, git behaviour, permission mode, review, routines, limits, whether Duet is ready. Then the commands: `/autopilot:start`, `/autopilot:status`, `/autopilot:needs`, `/autopilot:stop`, `/autopilot:customize`.

## Rules

- Change the project only as these steps say, and show config changes before writing them.
- Never put secrets in `.autopilot/`. Never ask for or handle tokens or passwords.
- Do not recommend running several Claude accounts to get past usage limits; autopilot waits for the limit to reset.
