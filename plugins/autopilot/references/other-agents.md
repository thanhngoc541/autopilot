# Using Autopilot with an agent other than Claude Code

These skills were written for Claude Code and installed for another agent with `install.mjs`. Everything works the same except what is listed here. The commands below come from each tool's documentation (December 2026); only the Claude Code path is tested by the author.

## Calling a skill

| Agent | How |
|---|---|
| Codex | `$autopilot-setup`, or `/skills` to pick one |
| Gemini CLI, Antigravity CLI | ask in words ("set up autopilot"); the agent offers the skill and asks to activate it |
| Grok Build | `/autopilot-setup` |

Where the text of a skill or guide says `/autopilot:name`, the skill here is `autopilot-name`. Where a skill offers a choice "with the question tool", ask the question in plain text.

## Two ways to run, as on Claude

- **In this session** (`autopilot-work`): you are the worker. Follow the guide exactly as written (`next`, `claim`, do the task, check, commit, `finish`). This needs nothing agent-specific and is the most reliable way on any agent.
- **The background runner** (`autopilot-start`): the script starts one headless session of an agent per task. It starts Claude Code unless `.autopilot/config.json` says otherwise.

## Making the runner start this agent

Set `agent.type` in `.autopilot/config.json`, and let autopilot do the commit:

```json
{ "agent": { "type": "codex" }, "git": { "mode": "runner" } }
```

| `agent.type` | Command the runner starts | What the session may do |
|---|---|---|
| `claude` (default) | `claude -p --permission-mode …` | as set in `claude.permission_mode` |
| `codex` | `codex exec --sandbox workspace-write -` | edit files and run commands inside the project folder |
| `gemini` | `gemini --approval-mode auto_edit` | edit files; shell commands are refused |
| `antigravity` | `agy --mode accept-edits -p "<task>"` | edit files; other actions are refused |
| `grok` | `grok --permission-mode acceptEdits --sandbox workspace --no-auto-update -p "<task>"` | edit files; writes limited to the project folder |
| `custom` | `agent.command` + `agent.args` | whatever that command allows |

- **`git.mode: "runner"`.** Outside Claude Code a session usually cannot commit from its sandbox, so autopilot commits each finished task itself, after its check passes, with `git add -A`. Start from a clean working tree: anything else lying in it goes into that commit.
- **The check matters more.** Where the session cannot run commands, it cannot run the tests. Autopilot's own run of `verify.command` is then the only proof, so set it.
- **Overrides.** `agent.command` (a string or an array), `agent.args` (replaces the preset's arguments; `{prompt}` marks where the task goes), `agent.prompt` (`stdin` or `arg`), `agent.model`, `agent.model_flag`. To give an agent more freedom (for example Gemini's `--approval-mode yolo` with `--sandbox`), set `agent.args` yourself, and only inside a disposable container.
- **Model tags.** `(opus)`, `(sonnet)`, `(haiku)`, `(fable)` name Claude models and are ignored for other agents. `(model:<id>)` and `agent.model` are passed on.
- **Usage limits.** Autopilot recognises limit and quota messages by their wording, tuned on Claude's. Another agent's message may not be recognised: the session then counts as an attempt, and after `limits.max_attempts` the task goes on HOLD instead of waiting. Look at the session log, then `resume`.
- **Windows.** `antigravity` and `grok` take the task as a command-line argument. Set `agent.command` to the full path of the executable so no shell is involved.
- **Not available:** `claude.permission_mode`, `claude.allowed_tools` and `doctor --probe-auto` apply to Claude Code only.

`node <this folder>/../scripts/autopilot.mjs doctor` shows whether the agent's CLI is found and warns about `git.mode`.

## Signing in for unattended runs

The runner uses whatever account the agent's CLI is signed in to on this computer. Sign in once yourself in a terminal. Autopilot never handles keys, and a skill must not ask for one.

## Instruction files

Autopilot tells every session to follow the project's instruction files. Each agent reads its own: Codex `AGENTS.md`; Gemini CLI `GEMINI.md`; Antigravity `GEMINI.md` and `AGENTS.md`; Grok Build `AGENTS.md` and `CLAUDE.md`. Put rules that must hold for every agent in `.autopilot/instructions.md`: autopilot adds that file to every session itself.

## No session reminder

Claude Code shows the autopilot state at the start of a session through a hook. Here, run `autopilot.mjs context` (or the `autopilot-status` skill) when you need it.

## Updating and removing

Run the installer again to update. `node install.mjs --uninstall` (with the same `--project` / `--target` / `--dir` as the install) removes the skills and this folder. The project's `.autopilot/` folder is never touched.
