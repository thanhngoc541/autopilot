# Duet: running the autopilot loop in Claude Duet (or any session)

[Claude Duet](https://claude.com/product/claude-duet) is Anthropic's agent app (iOS, Android and claude.ai). It has its own virtual machine and keeps working after you close the app, which makes it a good second worker for a project's task list while your computer is off.

The runner (`autopilot start`) opens a fresh headless `claude -p` session for every task. Duet cannot do that: the `claude` CLI inside its machine is not signed in, and your logins live on your own computer. **Never sign the CLI in there and never paste a token.** In Duet mode the session itself is the worker: it does the same loop by hand, one task at a time, using the same task list, rules, check and needs as the runner.

The same loop works in a Claude Code cloud session, and in any interactive session when the owner says "work through the tasks here".

`AP` below is the autopilot script. In a project that vendored it (`.autopilot/bin/autopilot.mjs` exists) use `node .autopilot/bin/autopilot.mjs`; with the plugin installed, `/autopilot:work` runs this guide for you.

## 0. For the owner: starting a Duet worker

Do this once on your computer (`/autopilot:setup` does it for you when you choose Duet):

1. `AP vendor` copies the script to `.autopilot/bin/autopilot.mjs` and this guide to `.autopilot/DUET.md`. Commit and push both: Duet only sees what is in the repository.
2. Set `claims.mode` to `refs` if the runner on your computer, or a second Duet, may work at the same time.
3. Set `setup_command` (how to install dependencies) and `verify.command` (the project's check).
4. Tag tasks that need your own machine with `(local)`.

Then, in the Claude Duet app, send a message like this (change the parts in angle brackets):

```
Work as an autopilot worker on <https://github.com/owner/repo>.
Clone it, read .autopilot/DUET.md and follow it exactly: one task at a time,
claim before you start, run the check, commit, finish, push.
My worker nickname is <duet-anna>. Do at most <5> tasks, then stop and tell me
what you finished, with the commits, and what is waiting for my decision.
```

Things to know:

- **Repository access.** Duet must be able to clone the repository and push to it. Anthropic's Duet page does not describe how a repository is connected, so the first run is the test: if the clone or the push fails, Duet should stop and tell you, and you connect GitHub in Duet's connected apps (or make the repository reachable) before trying again.
- **Usage.** Duet uses the same usage limits as the rest of your Claude plan, so a Duet worker and the runner on your computer draw from the same allowance. Say how many tasks to do.
- **Approvals.** Duet checks with you before important actions. Answering its questions in the app is how blocked tasks move on; the same items are recorded in `.autopilot/needs.jsonl`.
- **Recurring runs.** Duet has scheduled tasks. You can ask it to repeat the message above on a schedule (for example every weekday morning, at most 3 tasks). Scheduled tasks may run without asking for approval, so keep the task cap and the project's `never` rules tight.
- **Availability.** Duet is included in Pro, Max, Ultra and Team plans, and is not available in the EEA, the UK or Switzerland (as of December 2026).

## 1. Once per session

1. **Dependencies.** If `.autopilot/config.json` has a `setup_command`, run it (for example `pnpm install --frozen-lockfile`). Run it again whenever a pull changes the lockfile.
2. **Worker name.** Every worker needs its own name, so claims show who holds a task:
   - `git config autopilot.worker <nickname>` once per clone: a short nickname for the account or machine (`duet-anna`), never an email address, because claim names are pushed to the remote. Ask the owner if unsure.
   - `AP worker` prints the name this session uses (nickname plus a random id) and keeps it for the whole session. Tell the owner which name you use.
3. **Check.** `AP doctor` (a missing `claude-cli` is expected in Duet) and `AP status`.

Duet and cloud shells may not keep environment variables between commands. If you set `AUTOPILOT_WORKER` yourself, prefix every `AP` call with it.

## 2. The loop

One task from start to finish, then the next.

1. **Sync.** On a clean working tree, update the base branch (`git pull --rebase`, or the project's own sync command). Never fetch or pull with force.
2. **Pick.** `AP next --cloud` in Duet or a cloud session (it leaves out tasks tagged `(local)`); `AP next` on the owner's computer. It prints the task, its details and the rules. "No task ready" ends the loop.
3. **Claim.** `AP claim <KEY>`. Exit code 3 means another worker holds it: go back to 2 and take the next one. Hold one task at a time.
4. **Do it.** Plan, build and review in this one session, following the rules `next` printed and the project's CLAUDE.md. No `AUTOPILOT …` result line is needed in Duet.
5. **Check.** Run the project's check (`verify` in the output of `next`) and read the output. Only a pass goes on.
6. **Commit** as the rules say: only the files you changed, a message naming the task.
7. **Finish.** `AP finish <KEY> done --summary "<one line>"`. It runs the check again, ticks the task (or runs the project's done command), logs the session and releases the claim. If it reports the check failed, fix and repeat.
8. **Push.** Duet's machine is not your repository: work that is not pushed does not reach the owner.
   - `git.push` is true: push to the configured branch, without force.
   - `git.push` is false: push to a branch named `autopilot/<worker name>` and tell the owner; do not push to the base branch.
9. **Tell the owner** in the chat what was finished, with the commit.

Then back to 1, until no task is ready, the owner says stop, or the session is about to end.

## 3. Blocked, or stopping

- **Only the owner can unblock it** (a decision, access, a key, money, a visual sign-off):
  `AP need "<what the owner must do or decide>" --job <KEY>`, commit `.autopilot/needs.jsonl` (and any useful partial work), `AP finish <KEY> blocked`, push, and ask the owner in the chat too. Then take the next task.
- **Done up to a review point:** the same with `AP finish <KEY> gate`.
- **The session is ending mid-task:** commit work in progress to a branch `autopilot/wip-<KEY>`, push it, then `AP release <KEY>` so another worker can pick the task up. Say in the chat where the work is.
- **A claim left behind** by a session that ended expires after `claims.ttl_hours`; the owner can free it sooner with `AP release <KEY>`.

## 4. What Duet leaves to the owner's computer

- `AP start`, `AP run`: they need a signed-in `claude` CLI.
- Anything that reads a local login, keychain or `.env` that is not in the repository.
- Tasks tagged `(local)`: the owner marks tasks that need their machine (a device, a browser profile, a paid tool, a local database).
- Deploying, publishing, paying or signing in to accounts: never, even if Duet could (the project rules forbid it for every autopilot worker).
- Anything Duet's network or machine blocks (often: downloading browsers, reaching private hosts). Do not work around a block: leave a need.

Prefer tasks whose result the project's check can prove (logic, data, copy, scripts). Leave visual sign-offs for the owner.
- **Reviews and routines.** The independent review (`review.mode`) and `routines` run only in the runner on the owner's computer. A task you finish here is not reviewed by a second session, so run the check carefully and read your own diff before `finish`.

## 5. Several workers at once

A runner on the owner's computer and one or more Duet sessions can work on the same repository when `claims.mode` is `refs` (or `branches`): each claim is a small ref on the remote, and creating a ref that already exists is rejected, so two workers can never both take a task. `AP claims` lists who holds what. With `claims.mode` `off`, run only one worker at a time.
