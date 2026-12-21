---
name: add-task
description: Add one or more tasks to the project's autopilot task list, written so an unattended session can finish them - one outcome each, with context and a done-when check, split if too big, tagged for the right model or for a human. Use when the user says "add this to the autopilot", "queue this task", "put this on the roadmap for autopilot", or gives a rough list of things to do unattended.
argument-hint: "<what needs doing>"
---

# Add tasks for the autopilot

Input: `$ARGUMENTS` (one task or a rough list; a pasted note is fine).

`AP` means: `node "${CLAUDE_PLUGIN_ROOT}/scripts/autopilot.mjs"`, run from the project folder. It needs Node 18 or newer.

Read `${CLAUDE_PLUGIN_ROOT}/references/task-writing.md`, then:

1. `AP status --json` for the task source. For a Markdown source, read the task file and its section to match the existing ids, style and language. For `github`, tasks are issues with the configured label; for `command`, tasks come from the project's own tool: say which, and use it.
2. **Shape each task.** Look at the code enough to name the files or the pattern to follow and a concrete "done when". Split anything too big for one session; say how you split it. If a task hides a decision that is the owner's, ask it now (one question per decision), or tag the task `(human)`.
3. **Tag:** a model tag when the choice is clear; `(local)` when it needs this computer and Duet workers exist; `(human)` for anything that deploys, publishes, pays, signs in or needs taste.
4. **Show the tasks** exactly as they will be written, in priority order, and where they will go. Write them after the owner agrees (for GitHub, create the issues only after an explicit yes).
5. Confirm with `AP plan` that they are picked up, and show their keys.

Do not start the autopilot from this skill.
