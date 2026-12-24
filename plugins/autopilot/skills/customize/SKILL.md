---
name: customize
description: Change how Project Autopilot works in this project - where tasks come from, the check command, git behaviour (branch, push), permission mode and allowed commands, models, an independent review of finished tasks, routines (project commands run on a schedule), session limits and daily caps, rules and things sessions must never do, the project's own instructions for sessions, notifications, claims for several workers, and language. Use when the user says "customize autopilot", "change the autopilot settings", "make autopilot push", "use sonnet for autopilot", "add a rule for autopilot", "review every task", "run the health check every 6 hours", "limit autopilot to N sessions a day", or "reset autopilot settings".
argument-hint: "[what to change | reset <setting>]"
---

# Customize the autopilot

Input: `$ARGUMENTS` (what to change, in the owner's words; `reset <setting>`; or empty to see the current state).

`AP` means: `node "${CLAUDE_PLUGIN_ROOT}/scripts/autopilot.mjs"`, run from the project folder. It needs Node 18 or newer.

Read `${CLAUDE_PLUGIN_ROOT}/references/config.md`: every setting with its default, the permission modes, and what cannot be customized.

## No argument

Read `.autopilot/config.json` and `.autopilot/instructions.md`, and show a short table: each area (agent, tasks, check, git, permissions, models, review, routines, limits, rules, notifications, claims, language), its current value, and whether it is the default. Ask what to change.

## Making a change

1. Map the request to settings (one request may touch several), or to `.autopilot/instructions.md` when it is guidance rather than a switch ("prefer small commits", "the API lives in packages/api", "write tests first").
2. Check it against "What cannot be customized away" in `config.md`. If the request would remove one of those protections (let sessions deploy, switch accounts to dodge usage limits, skip the check and still call it done), say that it is fixed and why, and offer the closest safe alternative.
3. Riskier settings need the owner's explicit yes, with the consequence stated in one line: `git.push: true` (work leaves this computer without review), `permission_mode: bypassPermissions` (only in a disposable container), a wider `allowed_tools` list, `tasks.github_on_done: close`, a `notify.command` that sends data to a service, a new routine (it runs with the owner's shell permissions: show the exact command), `permission_mode: auto` (check it first with `AP doctor --probe-auto`).
4. Show the exact change (the JSON keys, or the lines added to `instructions.md`), then write it. Keep `config.json` to non-default values.
5. `AP doctor` to validate, and `AP plan --prompt` when the change affects what sessions are told, so the owner sees the new instructions.
6. If the runner is working, say that the change applies from the next run: `/autopilot:stop` then `/autopilot:start` to apply it now.
7. If the project vendored the script for Duet (`.autopilot/bin/` exists) and the plugin has been updated since, offer `AP vendor` again so Duet workers get the same version; remind the owner to commit the change.

## `reset <setting>`

Show the current and default value, confirm, remove the key from `config.json` (or the section from `instructions.md`). `reset all` lists everything first and asks once.

Never put secrets in the config or instructions.
