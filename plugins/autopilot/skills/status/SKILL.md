---
name: status
description: Show what Project Autopilot is doing in the current project - running or not, the current task, tasks ready and skipped, what is waiting for the owner, the last sessions, HOLD reasons and claims. Use when the user asks "what is autopilot doing", "autopilot status", "is it still running", "why did it stop", or "what's next on the autopilot".
---

# Autopilot status

`AP` means: `node "${CLAUDE_PLUGIN_ROOT}/scripts/autopilot.mjs"`, run from the project folder. It needs Node 18 or newer.

Run `AP status --json` and report, shortest first:

1. **State** in one sentence: running on which task (and since when), waiting for a usage limit until when, on HOLD, stopped by the owner, or idle with nothing left.
2. **Waiting for you:** every open need, with its id and task. This is what moves work forward; put it before everything else when there is any, and offer `/autopilot:needs`.
3. **HOLD:** the reason, then read the last session log of that task (path in `sessions`) and say in two lines what went wrong and what would fix it (a clearer task, a missing permission, a failing check). Offer `AP resume <KEY>`.
4. **Next tasks** (up to five) and the count remaining; **skipped** tasks with the reason for each.
5. **Last sessions:** result, task, minutes. `REVIEW_CHANGES` means the reviewer sent the task back: say which points (they are in that review's log). Mention routines that failed (`AP routines`). For a session that ended without a result or failed its check, look at its log before describing it.
6. With claims on: `AP claims`, who holds what and for how long. Point out claims older than `claims.ttl_hours`.

If the project is not set up, say so and offer `/autopilot:setup`. Report what the files say; do not guess at progress inside a running session.
