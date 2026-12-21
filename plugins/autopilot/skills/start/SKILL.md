---
name: start
description: Start Project Autopilot in the background for the current project, so Claude works through the task list unattended, one task per session. Use when the user says "start autopilot", "run autopilot", "let it work overnight", "continue the roadmap without me", or "resume autopilot".
argument-hint: "[--max N] [--task KEY] [--model M] [--once]"
---

# Start the autopilot

Input: `$ARGUMENTS`

`AP` means: `node "${CLAUDE_PLUGIN_ROOT}/scripts/autopilot.mjs"`, run from the project folder. It needs Node 18 or newer.

1. `AP status --json`. If the project is not set up, run `/autopilot:setup` instead. If it is already running, say so and show what it is working on.
2. Before starting, tell the owner in three lines what will happen: how many tasks are ready and the first three, the session cap (`--max` or `limits.max_sessions`), and the git behaviour (commits on which branch, pushes or not). Mention uncommitted changes in the working tree if there are any (`git status --short`): they may end up in autopilot's commits.
3. If it is on HOLD, show the HOLD reason and the last session's log for that task first; starting clears the HOLD, so the owner should know why it stopped.
4. `AP start $ARGUMENTS`. `--once` and `--task KEY` run in the background too.
5. Wait a few seconds, then `AP status` to confirm the first session started, and say how to follow along: `/autopilot:status`, the log file, `/autopilot:stop`.

The runner keeps going after this conversation ends and while the app is closed. It stops by itself when no task is left, the cap is reached, a task goes on HOLD, or the owner stops it. While a usage limit is in force it waits and resumes.

Starting uses the owner's Claude usage for every session. Do not start it unless the owner asked in this conversation.
