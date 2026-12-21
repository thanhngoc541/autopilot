---
name: stop
description: Stop Project Autopilot in the current project, or end a wait early. Use when the user says "stop autopilot", "pause autopilot", "kill the autopilot", "wake autopilot", or "try again now".
argument-hint: "[wake]"
---

# Stop (or wake) the autopilot

Input: `$ARGUMENTS`

`AP` means: `node "${CLAUDE_PLUGIN_ROOT}/scripts/autopilot.mjs"`, run from the project folder. It needs Node 18 or newer.

- **Stop:** `AP stop`. It ends the runner and the session in progress. Then show `git status --short`: a session that was cut off may have left uncommitted, half-done work. Describe what is there and let the owner decide (keep it for the next run, which continues from it, or discard it themselves). Do not discard anything yourself.
- **`wake`:** `AP wake` ends a wait for a usage limit or the network and tries again within about 15 seconds. If the limit is still in force it simply waits again.

Autopilot stays stopped until the owner starts it again (`/autopilot:start`).
