---
name: report
description: Report what Project Autopilot did over a period - tasks finished with their commits, sessions that failed or were retried, time and sessions used, what is waiting for the owner, and what to improve in the tasks or setup. Use when the user asks "what did autopilot do overnight", "autopilot report", "what got done", "summary of the last run", or "how is autopilot performing".
argument-hint: "[days, default 1]"
---

# Autopilot report

Input: `$ARGUMENTS` (number of days to cover; default 1).

`AP` means: `node "${CLAUDE_PLUGIN_ROOT}/scripts/autopilot.mjs"`, run from the project folder. It needs Node 18 or newer.

1. `AP report --days <n>` for the sessions, and `git log --since="<n> days ago" --oneline` for the commits. Match commits to tasks by the task key in the message.
2. Report, in this order:
   - **Headline:** N tasks done in M sessions and about T minutes; K waiting for you.
   - **Done:** each task with its commit and one line on what changed. For anything substantial, look at the diff before describing it; do not repeat the session's own claim.
   - **Did not finish:** each task with the result (no result line, timeout, failed check, blocked) and, from its session log, the actual cause in one or two lines.
   - **Reviews:** how many tasks were reviewed, how many were sent back and for what (from the review logs), and any task accepted after the last round.
   - **Routines:** runs and failures.
   - **Waiting for you:** open needs (offer `/autopilot:needs`).
   - **Limits:** how often it waited for a usage limit and for how long.
3. **What to improve**, only when the data shows it: tasks that needed several attempts (too big or vague: suggest a rewrite), a check that fails for reasons unrelated to the task, a permission that sessions keep being refused (suggest the `allowed_tools` entry), a rule sessions keep breaking (suggest wording for `instructions.md`). Offer `/autopilot:customize` to apply them.

Say what you verified yourself (diffs read, check run) and what you are only relaying from the logs.
