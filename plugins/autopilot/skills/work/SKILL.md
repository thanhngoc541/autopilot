---
name: work
description: Work through the project's autopilot task list inside this session (Duet mode) - pick the next task, claim it, do it, run the check, commit, finish, then the next one. This is how a Claude Duet or cloud session acts as an autopilot worker, since it cannot start headless sessions. Use when the user says "work through the tasks here", "be the autopilot", "do the next autopilot task", "run the Duet loop", or when a session in the cloud is asked to continue the roadmap.
argument-hint: "[number of tasks | KEY]"
---

# Be the autopilot worker in this session

Input: `$ARGUMENTS` (how many tasks to do, default 1 unless the owner said to keep going; or one task key).

`AP` means the autopilot script: `node .autopilot/bin/autopilot.mjs` when the project has it (Duet and cloud sessions), otherwise `node "${CLAUDE_PLUGIN_ROOT}/scripts/autopilot.mjs"`.

Read the guide and follow it exactly: `.autopilot/DUET.md` in the project if it exists, otherwise `${CLAUDE_PLUGIN_ROOT}/references/duet.md`. In short:

1. **Once:** run `setup_command` if dependencies are missing; `AP worker` and tell the owner the name; `AP status`.
2. **Per task:** sync on a clean tree → `AP next` (add `--cloud` in Duet or a cloud session) → `AP claim <KEY>` (exit 3: take another) → do the task under the printed rules and CLAUDE.md → run the check and read it → commit only your files → `AP finish <KEY> done --summary "<one line>"` → push as the guide says → tell the owner what was finished, with the commit.
3. **Blocked:** `AP need "<what the owner must decide>" --job <KEY>`, commit, `AP finish <KEY> blocked`, and ask the owner here too. If they answer in this conversation, close the need (`AP done <id>`), `AP resume <KEY>` and carry on.
4. **Stopping mid-task:** WIP commit on `autopilot/wip-<KEY>`, push, `AP release <KEY>`.

Differences from an unattended session: the owner may be reachable here, so a quick question in the chat is fine when it saves a blocked task, but do not wait on an answer: record the need and move to the next task. No `AUTOPILOT …` result line is needed.

Stop after the number of tasks asked for, when nothing is ready, or when the owner says so. End with a short list: finished (with commits), blocked (with the question), and what is next.

The rules `AP next` prints bind this session exactly as they bind a headless one: one task at a time, no deploys, no spending, no sign-ins, no force-pushes, nothing claimed done without a passing check. Never sign in the `claude` CLI or paste a token inside Duet or a cloud machine.
