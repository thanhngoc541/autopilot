---
name: help
description: Explain Project Autopilot - what it does, the two ways to run it (background runner on this computer, Claude Duet in the cloud), the commands, and the best next step for this project. Use when the user asks "what is autopilot", "how do I use the autopilot plugin", "autopilot help", or seems unsure where to start.
---

# Project Autopilot: overview

`AP` means: `node "${CLAUDE_PLUGIN_ROOT}/scripts/autopilot.mjs"`, run from the project folder. It needs Node 18 or newer.

Reply in the owner's language, short enough to read in a minute.

1. **What it is**, in three sentences: Claude works through the project's task list one task per session; each session does one task, runs the project's check and commits; autopilot waits out usage limits, retries, and collects what needs the owner's decision instead of guessing. Optionally a second session reviews each finished task, and project commands (routines) run between tasks.
2. **Where things stand:** from `AP status --json`: set up or not, running or not, tasks ready, items waiting.
3. **Two ways to run it:**
   - **Runner:** in the background on this computer (`/autopilot:start`), using the signed-in `claude` CLI.
   - **Claude Duet:** Anthropic's agent app works as a second worker from its own machine while this computer is off (`/autopilot:setup duet`, then one message in the Duet app).
4. **Commands:**

   | Command | Use it to |
   |---|---|
   | `/autopilot:setup` | set it up for this project, step by step (add `duet` for Claude Duet) |
   | `/autopilot:add-task` | queue tasks written so an unattended session can finish them |
   | `/autopilot:start` / `/autopilot:stop` | run it in the background, stop it, or end a wait |
   | `/autopilot:status` | see what it is doing and why it stopped |
   | `/autopilot:needs` | answer what it is waiting on you for |
   | `/autopilot:report` | see what got done and what to improve |
   | `/autopilot:work` | have this session do the next tasks itself (Duet mode) |
   | `/autopilot:customize` | change tasks source, check, git, permissions, models, review, routines, limits, rules |

5. **One next step**, from the state: not set up → `/autopilot:setup`; no tasks → `/autopilot:add-task`; needs open → `/autopilot:needs`; on HOLD → `/autopilot:status`; otherwise `/autopilot:start`.
