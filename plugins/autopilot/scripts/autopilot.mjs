#!/usr/bin/env node
/**
 * Project Autopilot: keeps Claude working through a project's task list, one task per session,
 * and waits out usage limits by itself. No dependencies; Node 18+.
 *
 * Two ways to run the same loop:
 *   - Runner (a computer with a signed-in `claude` CLI): `autopilot.mjs start` runs in the background and opens
 *     one headless `claude -p` session per task.
 *   - Duet (a cloud or interactive session that cannot start `claude -p`): the session itself is the worker and
 *     drives the loop with `next` / `claim` / `finish` / `release`. See references/duet.md.
 *
 * State lives in the project, in `.autopilot/`: config.json, instructions.md, needs.jsonl (tracked) and logs/ (ignored).
 * Run `autopilot.mjs help` for the commands.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SELF = fileURLToPath(import.meta.url);

// ------------------------------------------------------------------ config

export const DEFAULTS = {
  version: 1,
  tasks: {
    source: "markdown", // markdown | command | github
    file: "ROADMAP.md",
    section: "", // only checkboxes under this heading ("" = whole file)
    command: "", // source=command: prints a JSON array of {key,title,details?,model?}
    done_command: "", // source=command: run when a task is done; {key} is replaced
    github_label: "autopilot",
    github_on_done: "none", // none | close | label
  },
  claude: {
    command: "claude", // string, or ["node", "path/to/wrapper.mjs"]
    permission_mode: "acceptEdits",
    model: "",
    allowed_tools: [],
    extra_args: [],
  },
  // Which CLI runs the sessions. claude uses the block above. codex, gemini and grok are presets (experimental); custom needs command and args.
  agent: { type: "claude", command: "", args: [], prompt: "", model_flag: "", model: "" },
  limits: {
    max_sessions: 20, // per run
    max_sessions_per_day: 0, // 0 = no cap
    max_attempts: 3, // sessions without a result before the task is put on HOLD
    session_timeout_min: 90,
    limit_wait_min: 30, // when a usage-limit message has no readable reset time
    probe_min: 15, // while waiting, ask Claude a one-word question every N minutes; 0 = off
    blocked_retry_hours: 24,
  },
  git: { mode: "commit", push: false, branch: "" }, // mode: commit (the session commits) | runner (autopilot commits after the check) | none
  verify: { command: "", timeout_min: 20 },
  setup_command: "",
  claims: { mode: "off", ttl_hours: 12, remote: "origin" }, // off | refs | branches
  review: { mode: "off", model: "", max_rounds: 2 }, // off | all | tagged: a fresh session reviews each finished task
  routines: [], // [{ name, command, every_hours, on_fail: "log" | "need", timeout_min }]: project commands run on a schedule, no model
  rules: [],
  never: [],
  notify: { command: "", desktop: false },
  keep_awake: true,
  language: "",
};
const PERMISSION_MODES = ["default", "acceptEdits", "auto", "dontAsk", "plan", "bypassPermissions"];

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
export function merge(base, over) {
  const out = { ...base };
  for (const [k, v] of Object.entries(over || {})) out[k] = isObj(v) && isObj(base[k]) ? merge(base[k], v) : v;
  return out;
}

export function findRoot(start = process.cwd()) {
  let cur = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(cur, ".autopilot", "config.json"))) return cur;
    const up = path.dirname(cur);
    if (up === cur) return path.resolve(start);
    cur = up;
  }
}

export function paths(root) {
  const dir = path.join(root, ".autopilot");
  const logs = path.join(dir, "logs");
  return {
    root, dir, logs,
    config: path.join(dir, "config.json"),
    instructions: path.join(dir, "instructions.md"),
    needs: path.join(dir, "needs.jsonl"),
    state: path.join(logs, "state.json"),
    status: path.join(logs, "status.json"),
    sessions: path.join(logs, "sessions.jsonl"),
    out: path.join(logs, "autopilot.out"),
    sessionLogs: path.join(logs, "sessions"),
    STOPPED: path.join(logs, "STOPPED"),
    HOLD: path.join(logs, "HOLD"),
    WAKE: path.join(logs, "WAKE"),
  };
}

const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return fallback; } };
function writeJson(f, data) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f + ".tmp", JSON.stringify(data, null, 2) + "\n");
  fs.renameSync(f + ".tmp", f);
}
const readJsonl = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : []);
const appendJsonl = (f, row) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, JSON.stringify(row) + "\n"); };
const iso = () => new Date().toISOString();

export function loadConfig(root) {
  return merge(DEFAULTS, readJson(paths(root).config, {}));
}

export function validate(cfg, root) {
  const problems = [];
  if (!["markdown", "command", "github"].includes(cfg.tasks.source)) problems.push(`tasks.source "${cfg.tasks.source}" is not markdown, command or github`);
  if (cfg.tasks.source === "markdown" && !fs.existsSync(path.join(root, cfg.tasks.file))) problems.push(`task file ${cfg.tasks.file} does not exist`);
  if (cfg.tasks.source === "command" && !cfg.tasks.command) problems.push("tasks.command is empty");
  if (!AGENT_TYPES.includes(cfg.agent.type)) problems.push(`agent.type "${cfg.agent.type}" is not one of ${AGENT_TYPES.join(", ")}`);
  if (cfg.agent.type === "custom" && !(Array.isArray(cfg.agent.command) ? cfg.agent.command.length : cfg.agent.command)) problems.push("agent.type custom needs agent.command");
  if (cfg.agent.prompt && !["stdin", "arg"].includes(cfg.agent.prompt)) problems.push(`agent.prompt "${cfg.agent.prompt}" is not stdin or arg`);
  if (!PERMISSION_MODES.includes(cfg.claude.permission_mode)) problems.push(`claude.permission_mode "${cfg.claude.permission_mode}" is not one of ${PERMISSION_MODES.join(", ")}`);
  if (!["commit", "runner", "none"].includes(cfg.git.mode)) problems.push(`git.mode "${cfg.git.mode}" is not commit, runner or none`);
  if (!["off", "refs", "branches"].includes(cfg.claims.mode)) problems.push(`claims.mode "${cfg.claims.mode}" is not off, refs or branches`);
  if (!["none", "close", "label"].includes(cfg.tasks.github_on_done)) problems.push(`tasks.github_on_done "${cfg.tasks.github_on_done}" is not none, close or label`);
  if (!["off", "all", "tagged"].includes(cfg.review.mode)) problems.push(`review.mode "${cfg.review.mode}" is not off, all or tagged`);
  if (!Array.isArray(cfg.routines)) problems.push("routines must be a list");
  else cfg.routines.forEach((r, i) => { if (!r?.name || !r?.command || !(Number(r.every_hours) > 0)) problems.push(`routines[${i}] needs name, command and every_hours > 0`); });
  for (const k of ["max_sessions", "max_attempts", "session_timeout_min"]) if (!(Number(cfg.limits[k]) > 0)) problems.push(`limits.${k} must be a positive number`);
  return problems;
}

// ------------------------------------------------------------------ tasks

const MODEL_TAG = /\((opus|sonnet|haiku|fable)\)|\(model:([\w.-]+)\)/i;
const short = (s) => createHash("sha1").update(s).digest("hex").slice(0, 8);

export function taskFromText(raw) {
  const model = raw.match(MODEL_TAG);
  const human = /\((human|skip)\)/i.test(raw);
  const local = /\(local\)/i.test(raw);
  const review = /\(review\)/i.test(raw) ? true : /\(noreview\)/i.test(raw) ? false : null;
  const title = raw.replace(MODEL_TAG, "").replace(/\((human|skip|local|review|noreview)\)/gi, "").replace(/\s+/g, " ").trim();
  const id = title.match(/^\[([\w.-]+)\]/) || title.match(/^([A-Z][A-Z0-9]*-\d+)\b/) || title.match(/^#(\d+)\b/);
  return { key: id ? id[1] : `t-${short(title)}`, title, model: model ? (model[1] || model[2]).toLowerCase() : "", human, local, review };
}

/** Unticked checkboxes of a Markdown file, optionally only under one heading. Indented lines below a box are its details. */
export function parseMarkdownTasks(md, section = "") {
  const tasks = [];
  let inSection = !section, level = 0, last = null;
  for (const line of md.split(/\r?\n/)) {
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      last = null;
      if (section) {
        if (h[2].trim().toLowerCase().startsWith(section.toLowerCase())) { inSection = true; level = h[1].length; }
        else if (inSection && h[1].length <= level) inSection = false;
      }
      continue;
    }
    if (!inSection) continue;
    const box = line.match(/^\s*[-*+]\s+\[ \]\s+(.+)$/);
    if (box) { last = { ...taskFromText(box[1]), line, details: "" }; tasks.push(last); continue; }
    if (last && /^\s{2,}\S/.test(line) && !/^\s*[-*+]\s+\[[xX ]\]/.test(line)) last.details += (last.details ? "\n" : "") + line.trim();
    else if (line.trim()) last = null;
  }
  return tasks;
}

export function tickMarkdown(md, line) {
  const lines = md.split("\n");
  const i = lines.findIndex((l) => l.replace(/\r$/, "") === line);
  if (i < 0) return null;
  lines[i] = lines[i].replace("[ ]", "[x]");
  return lines.join("\n");
}

/** Undo a tick: used when a task said DONE but its check or its review failed. */
export function untickMarkdown(md, line) {
  const lines = md.split("\n"), ticked = line.replace("[ ]", "[x]");
  const i = lines.findIndex((l) => l.replace(/\r$/, "").replace("[X]", "[x]") === ticked);
  if (i < 0) return null;
  lines[i] = lines[i].replace(/\[[xX]\]/, "[ ]");
  return lines.join("\n");
}
export function reopen(cfg, root, job) {
  if (cfg.tasks.source !== "markdown" || !job.line) return false;
  const file = path.join(root, cfg.tasks.file);
  const md = untickMarkdown(fs.readFileSync(file, "utf8"), job.line);
  if (md === null) return false;
  fs.writeFileSync(file, md);
  return true;
}

const sh = (cmd, cwd, timeoutMs = 120_000) => spawnSync(cmd, { cwd, shell: true, encoding: "utf8", timeout: timeoutMs, maxBuffer: 20 * 1024 * 1024 });

export function loadTasks(cfg, root) {
  const t = cfg.tasks;
  if (t.source === "markdown") {
    const file = path.join(root, t.file);
    return fs.existsSync(file) ? parseMarkdownTasks(fs.readFileSync(file, "utf8"), t.section) : [];
  }
  if (t.source === "command") {
    const r = sh(t.command, root);
    if (r.status !== 0) throw new Error(`tasks.command failed: ${(r.stderr || r.stdout || "").trim().slice(0, 300)}`);
    const rows = JSON.parse(r.stdout);
    return rows.map((x) => (typeof x === "string" ? { ...taskFromText(x), details: "" } : { ...taskFromText(x.title || String(x.key)), ...x, key: String(x.key ?? taskFromText(x.title).key), details: x.details || "" }));
  }
  const r = spawnSync("gh", ["issue", "list", "--label", t.github_label, "--state", "open", "--limit", "50", "--json", "number,title,body"], { cwd: root, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`gh issue list failed: ${(r.stderr || "").trim().slice(0, 300)}`);
  return JSON.parse(r.stdout).reverse().map((i) => ({ ...taskFromText(i.title), key: `gh-${i.number}`, issue: i.number, details: (i.body || "").slice(0, 6000) }));
}

export function markDone(cfg, root, job) {
  const t = cfg.tasks;
  if (t.source === "markdown") {
    const file = path.join(root, t.file);
    const md = fs.readFileSync(file, "utf8");
    if (!job.line || !md.split("\n").some((l) => l.replace(/\r$/, "") === job.line)) return "already ticked";
    fs.writeFileSync(file, tickMarkdown(md, job.line));
    return "ticked by autopilot (left uncommitted if the session had already committed)";
  }
  if (t.source === "command" && t.done_command) {
    const r = sh(t.done_command.replaceAll("{key}", job.key), root);
    return r.status === 0 ? "done_command ran" : `done_command failed: ${(r.stderr || "").trim().slice(0, 200)}`;
  }
  if (t.source === "github" && job.issue && t.github_on_done !== "none") {
    const args = t.github_on_done === "close" ? ["issue", "close", String(job.issue)] : ["issue", "edit", String(job.issue), "--add-label", "autopilot-done", "--remove-label", t.github_label];
    const r = spawnSync("gh", args, { cwd: root, encoding: "utf8" });
    return r.status === 0 ? `issue ${t.github_on_done}` : `gh failed: ${(r.stderr || "").trim().slice(0, 200)}`;
  }
  return "recorded";
}

// ------------------------------------------------------------------ needs (things waiting for the owner)

export function openNeeds(p) {
  const open = new Map();
  for (const r of readJsonl(p.needs)) { if (r.done) open.delete(r.id); else if (r.text) open.set(r.id, r); }
  return [...open.values()];
}
export function addNeed(p, text, job = null, worker = null) {
  const id = short(`${text}|${Date.now()}|${Math.random()}`);
  appendJsonl(p.needs, { id, at: iso(), text: String(text).trim(), job, worker });
  return id;
}
export function closeNeed(p, id) {
  if (!openNeeds(p).some((n) => n.id === id)) return false;
  appendJsonl(p.needs, { id, at: iso(), done: true });
  return true;
}

// ------------------------------------------------------------------ state and candidates

export const loadState = (p) => ({ attempts: {}, blocked: {}, done: {}, verifyTail: {}, reviewNotes: {}, reviewRounds: {}, routines: {}, ...readJson(p.state, {}) });
export const saveState = (p, s) => writeJson(p.state, s);

/** Which tasks can be worked on now, in order, and which are skipped and why. */
export function candidates(cfg, root, { cloud = false, now = Date.now(), state = null, tasks = null } = {}) {
  const p = paths(root);
  state = state || loadState(p);
  tasks = tasks || loadTasks(cfg, root);
  const needJobs = new Set(openNeeds(p).map((n) => n.job));
  const everNeed = new Set(readJsonl(p.needs).map((n) => n.job));
  const jobs = [], skipped = [];
  for (const t of tasks) {
    const b = state.blocked[t.key];
    if (state.done[t.key] && cfg.tasks.source !== "markdown") continue;
    if (t.human) skipped.push({ ...t, why: "tagged (human): left for a person" });
    else if (t.local && cloud) skipped.push({ ...t, why: "tagged (local): needs the owner's computer" });
    else if (b && needJobs.has(t.key)) skipped.push({ ...t, why: `waiting for the owner since ${b.at} (${b.result}): open need` });
    else if (b && !everNeed.has(t.key) && now - Date.parse(b.at) < cfg.limits.blocked_retry_hours * 3600_000) skipped.push({ ...t, why: `${b.result} at ${b.at}: retried after ${cfg.limits.blocked_retry_hours} h, or now with "resume ${t.key}"` });
    else jobs.push(t);
  }
  return { jobs, skipped };
}

// ------------------------------------------------------------------ usage limits and network errors

export const LIMIT_RE = /(usage limit|limit reached|rate.?limit|hit your [\w\s-]*limit|\d+-hour limit|weekly limit|limit will reset|resets?\s+(at\s+)?\d|out of (extra )?usage|overloaded|quota (exceeded|exhausted|reached)|exceeded your (current )?quota|resource_exhausted|too many requests)/i;
export const NET_RE = /ENOTFOUND|ENETUNREACH|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|Can't reach the API|No internet route|fetch failed/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const hour24 = (h, ap) => { let x = Number(h); if (/pm/i.test(ap || "") && x < 12) x += 12; if (/am/i.test(ap || "") && x === 12) x = 0; return x; };

/** Milliseconds until a usage limit resets, or null when the text is not a limit message. */
export function limitWait(output, { now = new Date(), fallbackMin = 30, marginMs = 120_000 } = {}) {
  if (!LIMIT_RE.test(output)) return null;
  const epoch = output.match(/limit reached\|(\d{10})/i);
  if (epoch) return Math.max(60_000, Number(epoch[1]) * 1000 - now.getTime() + marginMs);
  const md = output.match(/resets?\s+(?:on\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:,?\s*(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?)?/i);
  if (md) {
    const t = new Date(now);
    t.setMonth(MONTHS.indexOf(md[1].toLowerCase()), Number(md[2]));
    t.setHours(md[3] ? hour24(md[3], md[5]) : 0, Number(md[4] ?? 0), 0, 0);
    if (t.getTime() <= now.getTime() - 86_400_000) t.setFullYear(t.getFullYear() + 1);
    return Math.max(60_000, t.getTime() - now.getTime() + marginMs);
  }
  const m = output.match(/resets?\s*(?:at\s*)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
  if (m) {
    const h = hour24(m[1], m[3]), min = Number(m[2] ?? 0);
    if (h > 23 || min > 59) return fallbackMin * 60_000;
    const t = new Date(now);
    t.setHours(h, min, 0, 0);
    if (t.getTime() <= now.getTime()) t.setDate(t.getDate() + 1);
    return t.getTime() - now.getTime() + marginMs;
  }
  return fallbackMin * 60_000;
}

export function outcome(out) {
  const m = [...String(out).matchAll(/^AUTOPILOT (DONE|GATE|BLOCKED)\b/gm)].at(-1);
  return m ? m[1] : null;
}

export function reviewOutcome(out) {
  const m = [...String(out).matchAll(/^AUTOPILOT REVIEW-(OK|CHANGES)\b/gm)].at(-1);
  return m ? m[1] : null;
}
export const wantsReview = (cfg, job, state) => (job.review ?? cfg.review.mode === "all") && cfg.review.mode !== "off" && (state.reviewRounds[job.key] || 0) < cfg.review.max_rounds;

// ------------------------------------------------------------------ the instructions each session gets

const selfCmd = (root) => `node "${path.relative(root, SELF).startsWith("..") ? SELF : path.relative(root, SELF)}"`;

export function rulesFor(cfg, root, job) {
  const rules = [];
  rules.push("Do only this task. Leave unrelated code, files and tasks as they are; note anything else you find in your final summary.");
  rules.push("Follow the project's instruction files (CLAUDE.md, AGENTS.md, GEMINI.md, whichever exist) and its existing conventions.");
  if (cfg.git.mode === "commit") {
    rules.push(`Git: stage only the files you changed (never \`git add -A\`), commit on ${cfg.git.branch ? `branch \`${cfg.git.branch}\`` : "the current branch"} with a message that names the task (${job.key})${cfg.git.push ? ", then push without force" : ". Do not push"}. Never force-push, reset --hard, rebase shared history, delete branches or stash: other sessions may share this folder.`);
  } else if (cfg.git.mode === "runner") rules.push("Git: do not commit, push, switch branches or stash. Leave your changes in the working tree: autopilot commits them after its check passes. Change only files that belong to this task, because everything changed in the working tree goes into that commit.");
  else rules.push("Git: do not commit, push, switch branches or stash. Leave your changes in the working tree.");
  if (cfg.verify.command) rules.push(`Before you finish, run \`${cfg.verify.command}\` and read its output. Only a passing run counts as done; autopilot runs it again after you.`);
  else rules.push("Before you finish, check your work the way this project does (its tests, type check, linter or a real run). Do not claim a result you did not see.");
  if (cfg.tasks.source === "markdown") rules.push(`When the task is done, change its line in ${cfg.tasks.file} from \`- [ ]\` to \`- [x]\`${cfg.git.mode === "commit" ? " in the same commit" : ""}.`);
  rules.push("Never: deploy or publish, spend money or call paid services, sign in to accounts, read or print secrets, or change anything outside this project folder. If the task needs one of these, stop and leave a need (below).");
  for (const n of cfg.never) rules.push(`Never: ${n}`);
  for (const r of cfg.rules) rules.push(r);
  rules.push(`When only the owner can unblock you (a decision, access, money, a sign-off), record it in one short line${cfg.language ? ` in ${cfg.language}` : ""}: ${selfCmd(root)} need "<what the owner must do or decide>" --job ${job.key}${cfg.git.mode === "commit" ? " (it is saved in .autopilot/needs.jsonl: include that file in your commit)" : ""}`);
  return rules;
}

export function buildPrompt(cfg, root, job, { attempt = 0, verifyTail = "", reviewNotes = "" } = {}) {
  const p = paths(root);
  const custom = fs.existsSync(p.instructions) ? fs.readFileSync(p.instructions, "utf8").trim() : "";
  return [
    "You are running unattended as this project's autopilot. Nobody is watching and nobody can answer: do not ask questions, decide and note what you decided.",
    `Your only job in this session (${job.key}): ${job.title}`,
    job.details ? `Details:\n${job.details}` : "",
    attempt > 0 ? `This is attempt ${attempt + 1}. An earlier session on this task ended without a result: look at \`git status\`, \`git log\` and the task's files first, and continue from what is there.` : "",
    verifyTail ? `The last attempt said DONE but the check failed. End of its output:\n${verifyTail}` : "",
    reviewNotes ? `A reviewer read the last attempt and asked for changes. Its work is still in the repository: fix these points, do not start over.\n${reviewNotes}` : "",
    "Rules:\n" + rulesFor(cfg, root, job).map((r) => `- ${r}`).join("\n"),
    custom ? `Project instructions for autopilot sessions:\n${custom}` : "",
    cfg.language ? `Write commit messages as the project does; write notes for the owner in ${cfg.language}.` : "",
    `End with a three-line summary of what you did, then as the very last line exactly one of:
AUTOPILOT DONE ${job.key}      (the task is finished and checked)
AUTOPILOT GATE ${job.key}      (done up to a point that needs the owner's review; you left a need)
AUTOPILOT BLOCKED ${job.key}   (cannot continue; you left a need saying why)`,
  ].filter(Boolean).join("\n\n");
}

/** Instructions for the fresh session that reviews a finished task. It reads and judges; it changes nothing. */
export function buildReviewPrompt(cfg, root, job, base = "") {
  const p = paths(root);
  const custom = fs.existsSync(p.instructions) ? fs.readFileSync(p.instructions, "utf8").trim() : "";
  const diff = base ? `\`git diff ${base}\` (everything since the task started, committed or not) and \`git log ${base}..HEAD --oneline\`` : "`git status` and `git diff` (the working tree)";
  return [
    "You are running unattended as the reviewer for this project's autopilot. Another session just finished a task and says it is done. You did not write this work: read it with fresh eyes. Nobody can answer questions.",
    `The task (${job.key}): ${job.title}`,
    job.details ? `Details:\n${job.details}` : "",
    `Look at the change with ${diff}, and read the files around it.`,
    `Judge only what matters:
- Does the change do what the task asks, including every "done when" in the details?
- Is there a bug, a broken edge case, or a case the tests do not cover that would fail?
- Do the new tests check real behaviour, or would they pass with a wrong implementation?
- Did it change anything unrelated to the task, or break one of the project's rules?
${cfg.verify.command ? `You may run \`${cfg.verify.command}\` and other read-only commands. ` : ""}Do not edit, create or delete any file, and do not commit: you only report.
Do not ask for style changes, renames or extras the task did not ask for. If the work is correct and complete, say so.`,
    custom ? `Project instructions for autopilot sessions:\n${custom}` : "",
    `If changes are needed, list them as numbered points, each with the file and line and what must change, specific enough that another session can fix it without asking.
Then, as the very last line, exactly one of:
AUTOPILOT REVIEW-OK ${job.key}        (correct and complete)
AUTOPILOT REVIEW-CHANGES ${job.key}   (the numbered points above must be fixed first)`,
  ].filter(Boolean).join("\n\n");
}

// ------------------------------------------------------------------ claims (several workers on one repository)

const git = (root, args, opts = {}) => spawnSync("git", args, { cwd: root, encoding: "utf8", ...opts });
const claimRef = (cfg, key) => `${cfg.claims.mode === "branches" ? "refs/heads/autopilot-claims" : "refs/autopilot/claims"}/${key.replace(/[^\w.-]+/g, "-")}`;

export function workerName(root) {
  if (process.env.AUTOPILOT_WORKER) return process.env.AUTOPILOT_WORKER;
  const g = git(root, ["rev-parse", "--git-dir"]);
  const file = g.status === 0 ? path.join(path.resolve(root, g.stdout.trim()), "autopilot-worker") : path.join(paths(root).logs, "worker");
  if (fs.existsSync(file)) return fs.readFileSync(file, "utf8").trim();
  const label = git(root, ["config", "autopilot.worker"]).stdout?.trim() || os.hostname().split(".")[0].toLowerCase().replace(/[^\w-]+/g, "-") || "worker";
  const name = `${label}-${randomBytes(3).toString("hex")}`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, name + "\n");
  return name;
}

function claimHolder(cfg, root, ref) {
  const ls = git(root, ["ls-remote", cfg.claims.remote, ref]);
  if (ls.status !== 0 || !ls.stdout.trim()) return null;
  if (git(root, ["fetch", "-q", cfg.claims.remote, ref]).status !== 0) return { worker: "unknown", at: "" };
  try { return JSON.parse(git(root, ["log", "-1", "--format=%B", "FETCH_HEAD"]).stdout.trim()); } catch { return { worker: "unknown", at: "" }; }
}

/**
 * Take a task so no other worker starts it. The claim is a small commit pushed to its own ref on the remote:
 * creating a ref that already exists is rejected, which makes the claim atomic and leaves every branch untouched.
 */
export function claim(cfg, root, key, { retry = true } = {}) {
  if (cfg.claims.mode === "off") return { ok: true, mode: "off" };
  const worker = workerName(root), ref = claimRef(cfg, key);
  const tree = git(root, ["mktree"], { input: "" }).stdout.trim();
  const env = { ...process.env, GIT_AUTHOR_NAME: worker, GIT_AUTHOR_EMAIL: "autopilot@localhost", GIT_COMMITTER_NAME: worker, GIT_COMMITTER_EMAIL: "autopilot@localhost" };
  const made = git(root, ["commit-tree", tree, "-m", JSON.stringify({ key, worker, at: iso() })], { env });
  if (made.status !== 0) return { ok: false, error: made.stderr.trim() };
  const push = git(root, ["push", "-q", cfg.claims.remote, `${made.stdout.trim()}:${ref}`]);
  if (push.status === 0) return { ok: true, worker, ref };
  const holder = claimHolder(cfg, root, ref);
  if (!holder) return { ok: false, error: `could not push the claim: ${push.stderr.trim().slice(0, 300)}` };
  if (holder.worker === worker) return { ok: true, worker, ref, already: true };
  const ageH = (Date.now() - Date.parse(holder.at || 0)) / 3600_000;
  if (retry && holder.at && ageH > cfg.claims.ttl_hours) { release(cfg, root, key); return claim(cfg, root, key, { retry: false }); }
  return { ok: false, taken: true, holder };
}
export function release(cfg, root, key) {
  if (cfg.claims.mode === "off") return true;
  return git(root, ["push", "-q", cfg.claims.remote, `:${claimRef(cfg, key)}`]).status === 0;
}
export function listClaims(cfg, root) {
  if (cfg.claims.mode === "off") return [];
  const prefix = claimRef(cfg, "x").slice(0, -1);
  const ls = git(root, ["ls-remote", cfg.claims.remote, `${prefix}*`]);
  return (ls.stdout || "").split("\n").filter(Boolean).map((l) => {
    const ref = l.split(/\s+/)[1];
    return { key: ref.slice(prefix.length), ref, ...(claimHolder(cfg, root, ref) || {}) };
  });
}

// ------------------------------------------------------------------ running sessions

const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
function killTree(pid) {
  if (!pid) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"]);
  else { try { process.kill(-pid, "SIGTERM"); } catch { try { process.kill(pid, "SIGTERM"); } catch {} } }
}

/** How each supported CLI runs one prompt without a person. Only claude is the tested default; the others are presets
 *  taken from each tool's documentation and can be overridden field by field in config.agent. */
export const AGENT_PRESETS = {
// OpenAI Codex. The workspace-write sandbox lets the session edit files and run commands in the project folder.
  codex: { command: "codex", args: ["exec", "--sandbox", "workspace-write"], prompt: "stdin", stdin_marker: "-", model_args: ["-c", "model={model}"] },
  // Gemini CLI. auto_edit approves file edits only; shell commands are refused, so the runner does the check and the commit.
  gemini: { command: "gemini", args: ["--approval-mode", "auto_edit"], prompt: "stdin", model_args: ["--model", "{model}"] },
  // Antigravity CLI (the successor of Gemini CLI). It takes the prompt as an argument.
  antigravity: { command: "agy", args: ["--mode", "accept-edits", "-p", "{prompt}"], prompt: "arg", model_args: ["--model", "{model}"] },
  // xAI Grok Build. Edits are accepted, writes are limited to the project folder; the prompt is an argument.
  grok: { command: "grok", args: ["--permission-mode", "acceptEdits", "--sandbox", "workspace", "--no-auto-update", "-p", "{prompt}"], prompt: "arg", model_args: ["--model", "{model}"] },
};
export const AGENT_TYPES = ["claude", ...Object.keys(AGENT_PRESETS), "custom"];
const CLAUDE_MODEL_TAGS = ["opus", "sonnet", "haiku", "fable"];

/** The command line for one session: { cmd: [exe, ...fixed], args, input, bare }. */
export function sessionCommand(cfg, { model = "", probe = false, text = "" } = {}) {
  if (cfg.agent.type === "claude") {
    const cmd = Array.isArray(cfg.claude.command) ? cfg.claude.command : [process.env.AUTOPILOT_CLAUDE || cfg.claude.command];
    let args;
    if (probe) args = ["-p", "--output-format", "text", "--tools", ""];
    else {
      args = ["-p", "--permission-mode", cfg.claude.permission_mode, "--output-format", "text"];
      if (model || cfg.claude.model) args.push("--model", model || cfg.claude.model);
      if (cfg.claude.allowed_tools.length) args.push("--allowedTools", ...cfg.claude.allowed_tools);
      args.push(...cfg.claude.extra_args);
    }
    return { cmd, args, input: text, bare: !Array.isArray(cfg.claude.command) && !/[\\/]/.test(cmd[0]) };
  }
  const preset = AGENT_PRESETS[cfg.agent.type] || {};
  const command = (Array.isArray(cfg.agent.command) ? cfg.agent.command.length : cfg.agent.command) ? cfg.agent.command : preset.command;
  const cmd = Array.isArray(command) ? command : [process.env.AUTOPILOT_AGENT || command];
  const args = [...(cfg.agent.args.length ? cfg.agent.args : preset.args || [])];
  const modelArgs = cfg.agent.model_flag ? [cfg.agent.model_flag, "{model}"] : preset.model_args || [];
  // opus / sonnet / haiku / fable tags name Claude models: another agent ignores them and uses its own default.
  const m = (CLAUDE_MODEL_TAGS.includes(model) ? "" : model) || cfg.agent.model;
  // The model goes before a prompt argument, never after it.
  const at0 = args.indexOf("{prompt}");
  if (m && modelArgs.length) args.splice(at0 >= 0 ? at0 - (args[at0 - 1] === "-p" ? 1 : 0) : args.length, 0, ...modelArgs.map((a) => a.replace("{model}", m)));
  let input = text;
  if ((cfg.agent.prompt || preset.prompt || "stdin") === "arg") {
    const at = args.indexOf("{prompt}");
    if (at >= 0) args[at] = text; else args.push(text);
    input = "";
  } else if (preset.stdin_marker && !cfg.agent.args.length) args.push(preset.stdin_marker);
  return { cmd, args, input, bare: !Array.isArray(command) && !/[\\/]/.test(cmd[0]) };
}
export const agentName = (cfg) => (cfg.agent.type === "claude" ? "Claude" : cfg.agent.type === "custom" ? "the agent" : cfg.agent.type);

function agentSpawn(spec, opts) {
  return spawn(spec.cmd[0], [...spec.cmd.slice(1), ...spec.args], { ...opts, shell: process.platform === "win32" && spec.bare, detached: process.platform !== "win32" });
}

/** One headless session. The instructions go in on stdin where the CLI allows it, so their length and quoting never matter. */
export function runSession(cfg, root, text, { model = "", logFile = null, timeoutMs = 0, onChild = null } = {}) {
  return new Promise((resolve) => {
    const spec = sessionCommand(cfg, { model, text });
    let out = "", timedOut = false;
    const child = agentSpawn(spec, { cwd: root, stdio: ["pipe", "pipe", "pipe"] });
    onChild?.(child);
    const log = logFile ? fs.createWriteStream(logFile, { flags: "a" }) : null;
    const take = (d) => { out = (out + d).slice(-400_000); log?.write(d); };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.stdin.on("error", () => {});
    child.stdin.end(spec.input);
    const timer = timeoutMs ? setTimeout(() => { timedOut = true; killTree(child.pid); }, timeoutMs) : null;
    const end = (code) => { clearTimeout(timer); log?.end(); onChild?.(null); resolve({ code, out, timedOut }); };
    child.on("error", (e) => { take(`\n[autopilot] could not start ${agentName(cfg)}: ${e.message}\n`); end(127); });
    child.on("close", end);
  });
}

function probe(cfg) {
  return new Promise((resolve) => {
    const spec = sessionCommand(cfg, { probe: true, text: "Reply with the single word OK." });
    const child = agentSpawn(spec, { cwd: os.tmpdir(), stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stdin.on("error", () => {});
    child.stdin.end(spec.input);
    const timer = setTimeout(() => killTree(child.pid), 120_000);
    child.on("error", () => { clearTimeout(timer); resolve(false); });
    child.on("close", (code) => { clearTimeout(timer); resolve(code === 0 && /\bOK\b/i.test(out) && !LIMIT_RE.test(out)); });
  });
}

const testWait = () => (process.env.AUTOPILOT_TEST_WAIT_MS ? Number(process.env.AUTOPILOT_TEST_WAIT_MS) : null);
async function waitOut(p, waitMs, { probeFn = null, probeEveryMs = 0 } = {}) {
  const ms = testWait() ?? waitMs, end = Date.now() + ms;
  let nextProbe = probeFn && probeEveryMs ? Date.now() + probeEveryMs : Infinity;
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, Math.min(testWait() ?? 15_000, end - Date.now())));
    if (fs.existsSync(p.WAKE)) { fs.rmSync(p.WAKE, { force: true }); return "wake"; }
    if (fs.existsSync(p.STOPPED)) return "stopped";
    if (Date.now() >= nextProbe && Date.now() < end) { if (await probeFn()) return "probe"; nextProbe = Date.now() + probeEveryMs; }
  }
  return "time";
}

function notify(cfg, root, event, message) {
  try {
    if (cfg.notify.desktop && process.platform === "darwin") spawn("osascript", ["-e", `display notification ${JSON.stringify(message)} with title "Autopilot"`], { stdio: "ignore", detached: true }).unref();
    if (cfg.notify.command) spawn(cfg.notify.command, { cwd: root, shell: true, stdio: "ignore", detached: true, env: { ...process.env, AUTOPILOT_EVENT: event, AUTOPILOT_MESSAGE: message } }).unref();
  } catch {}
}

function runVerify(cfg, root) {
  if (!cfg.verify.command) return { ok: true, tail: "" };
  const r = sh(cfg.verify.command, root, cfg.verify.timeout_min * 60_000);
  return { ok: r.status === 0, tail: `${r.stdout || ""}${r.stderr || ""}`.slice(-3000) };
}

const sessionsToday = (p) => { const day = iso().slice(0, 10); return readJsonl(p.sessions).filter((s) => s.at?.startsWith(day) && !["duet", "routine"].includes(s.mode)).length; };

/** Close a task after a session reported a result. Shared by the runner and by `finish` (Duet). */
export function settle(cfg, root, job, result, { state, skipVerify = false, verified = null, notes = "" } = {}) {
  const p = paths(root);
  state = state || loadState(p);
  let note = "";
  if (result === "DONE") {
    const v = verified || (skipVerify ? { ok: true, tail: "" } : runVerify(cfg, root));
    if (!v.ok) {
      state.attempts[job.key] = (state.attempts[job.key] || 0) + 1;
      state.verifyTail[job.key] = v.tail;
      reopen(cfg, root, job);
      saveState(p, state);
      return { result: "VERIFY_FAILED", note: `\`${cfg.verify.command}\` failed`, tail: v.tail };
    }
    note = markDone(cfg, root, job);
    if ((state.reviewRounds[job.key] || 0) >= cfg.review.max_rounds && state.reviewNotes[job.key]) {
      addNeed(p, `${job.key} was finished after ${cfg.review.max_rounds} review round(s) that still asked for changes: have a look at it`, job.key);
      note += "; review rounds used up, left a need";
    }
    state.done[job.key] = iso();
    for (const k of ["attempts", "blocked", "verifyTail", "reviewNotes", "reviewRounds"]) delete state[k][job.key];
  } else if (result === "REVIEW_CHANGES") {
    state.reviewRounds[job.key] = (state.reviewRounds[job.key] || 0) + 1;
    state.reviewNotes[job.key] = notes;
    delete state.verifyTail[job.key];
    reopen(cfg, root, job);
    note = `review round ${state.reviewRounds[job.key]}/${cfg.review.max_rounds} asked for changes`;
  } else if (result === "BLOCKED" || result === "GATE") {
    state.blocked[job.key] = { at: iso(), result };
    delete state.attempts[job.key];
  } else state.attempts[job.key] = (state.attempts[job.key] || 0) + 1;
  saveState(p, state);
  return { result, note };
}

/** git.mode "runner": autopilot commits a finished task itself, for agents whose sandbox keeps sessions out of .git. */
export function commitTask(cfg, root, job) {
  if (git(root, ["rev-parse", "--is-inside-work-tree"]).status !== 0) return { ok: false, note: "not a git repository" };
  git(root, ["add", "-A"]);
  if (git(root, ["diff", "--cached", "--quiet"]).status === 0) return { ok: true, note: "nothing to commit" };
  const subject = (job.title.startsWith(job.key) ? job.title : `${job.key} ${job.title}`).slice(0, 100);
  const c = git(root, ["commit", "-m", subject]);
  if (c.status !== 0) return { ok: false, note: `commit failed: ${(c.stderr || c.stdout || "").trim().split("\n")[0]}` };
  if (cfg.git.push) {
    const pu = git(root, ["push"]);
    if (pu.status !== 0) return { ok: true, note: `committed; push failed: ${(pu.stderr || "").trim().split("\n").at(-1)}` };
  }
  return { ok: true, note: `committed${cfg.git.push ? " and pushed" : ""}` };
}

// ------------------------------------------------------------------ routines: project commands on a schedule, no model

export function routinesDue(cfg, state, now = Date.now()) {
  return cfg.routines.filter((r) => now - (Date.parse(state.routines[r.name]?.at || 0) || 0) >= Number(r.every_hours) * 3600_000);
}
export function runRoutine(cfg, root, r, state) {
  const p = paths(root), started = Date.now();
  const res = sh(r.command, root, Number(r.timeout_min || 10) * 60_000);
  const ok = res.status === 0;
  const tail = `${res.stdout || ""}${res.stderr || ""}`.trim().slice(-1500);
  state.routines[r.name] = { at: iso(), ok };
  saveState(p, state);
  appendJsonl(p.sessions, { at: iso(), mode: "routine", job: r.name, title: r.command, result: ok ? "OK" : "FAILED", minutes: Math.round((Date.now() - started) / 6000) / 10, note: ok ? undefined : tail.slice(-300) });
  if (!ok && r.on_fail === "need") {
    const text = `Routine "${r.name}" failed: ${tail.split("\n").filter(Boolean).at(-1) || "no output"}`;
    if (!openNeeds(p).some((n) => n.job === `routine:${r.name}`)) addNeed(p, text, `routine:${r.name}`);
  }
  return { ok, tail };
}

export async function run(root, flags = {}) {
  const cfg = loadConfig(root), p = paths(root);
  const problems = validate(cfg, root);
  if (problems.length) { console.error("Config problems:\n- " + problems.join("\n- ")); return 2; }
  fs.mkdirSync(p.sessionLogs, { recursive: true });
  const old = readJson(p.status, null);
  if (old?.pid && old.pid !== process.pid && pidAlive(old.pid) && ["working", "waiting", "starting"].includes(old.state)) { console.error(`Autopilot is already running here (pid ${old.pid}).`); return 1; }
  fs.rmSync(p.STOPPED, { force: true });
  if (!flags.keepHold) fs.rmSync(p.HOLD, { force: true });

  const log = (m) => console.log(`[${new Date().toLocaleString("sv")}] ${m}`);
  const status = (s) => writeJson(p.status, { ...s, pid: process.pid, at: iso(), worker });
  const worker = workerName(root);
  const max = flags.once ? 1 : Number(flags.max || cfg.limits.max_sessions);
  let child = null, stopping = false;
  const stop = () => { stopping = true; if (child) killTree(child.pid); status({ state: "stopped" }); process.exit(0); };
  process.on("SIGINT", stop); process.on("SIGTERM", stop);
  if (cfg.keep_awake && process.platform === "darwin" && !flags["allow-sleep"]) spawn("caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore", detached: true }).unref();

  log(`autopilot started as ${worker}: up to ${max} session(s), tasks from ${cfg.tasks.source}${cfg.tasks.source === "markdown" ? ` (${cfg.tasks.file})` : ""}`);
  status({ state: "starting" });
  let done = 0, sessions = 0;
  const skipRun = new Set();
  const headSha = () => { const r = git(root, ["rev-parse", "HEAD"]); return r.status === 0 ? r.stdout.trim() : ""; };

  // One session of a given kind for a job. Waits out usage limits and lost connections, then tries again.
  // Returns null when the owner stopped autopilot meanwhile.
  async function session(kind, job, text, model, resultOf) {
    for (;;) {
      sessions++;
      const logFile = path.join(p.sessionLogs, `${iso().replace(/[:.]/g, "-")}-${job.key.replace(/[^\w.-]+/g, "-")}${kind === "review" ? "-review" : ""}.log`);
      status({ state: "working", phase: kind, job: job.key, title: job.title, session: sessions, max, log: logFile });
      const started = Date.now();
      const r = await runSession(cfg, root, text, { model, logFile, timeoutMs: cfg.limits.session_timeout_min * 60_000, onChild: (c2) => (child = c2) });
      if (stopping) return null;
      const result = resultOf(r.out);
      const entry = { at: iso(), mode: kind === "review" ? "review" : "runner", worker, job: job.key, title: job.title, model: model || (cfg.agent.type === "claude" ? cfg.claude.model : cfg.agent.model) || "default", ...(cfg.agent.type === "claude" ? {} : { agent: cfg.agent.type }), minutes: Math.round((Date.now() - started) / 6000) / 10, code: r.code, log: path.relative(root, logFile) };
      const tail = r.out.slice(-3000);
      const wait = result ? null : limitWait(tail, { fallbackMin: cfg.limits.limit_wait_min });
      if (wait !== null) {
        sessions--;
        appendJsonl(p.sessions, { ...entry, result: "LIMIT" });
        const until = new Date(Date.now() + wait);
        log(`usage limit: waiting until about ${until.toLocaleTimeString()} (touch ${path.relative(root, p.WAKE)} or "autopilot wake" to try sooner).`);
        status({ state: "waiting", why: "usage limit", until: until.toISOString(), job: job.key });
        const why = await waitOut(p, wait, { probeFn: cfg.limits.probe_min > 0 ? () => probe(cfg) : null, probeEveryMs: cfg.limits.probe_min * 60_000 });
        log(why === "wake" ? "woken up: trying again." : why === "probe" ? "Claude answers again: carrying on." : why === "stopped" ? "stopped while waiting." : "wait over: trying again.");
        if (why === "stopped") return null;
        continue;
      }
      if (!result && r.code !== 0 && NET_RE.test(tail)) {
        sessions--;
        appendJsonl(p.sessions, { ...entry, result: "NETWORK" });
        log("no connection: waiting 5 minutes.");
        status({ state: "waiting", why: "network", job: job.key });
        if ((await waitOut(p, 300_000)) === "stopped") return null;
        continue;
      }
      return { r, result, entry };
    }
  }

  while (sessions < max && !stopping) {
    if (fs.existsSync(p.STOPPED)) { log("stopped by the owner."); break; }
    if (cfg.limits.max_sessions_per_day && sessionsToday(p) >= cfg.limits.max_sessions_per_day) { log(`daily cap of ${cfg.limits.max_sessions_per_day} sessions reached.`); break; }
    const state = loadState(p);
    for (const r of routinesDue(cfg, state)) {
      status({ state: "working", phase: "routine", job: r.name });
      const res = runRoutine(cfg, root, r, state);
      log(`routine ${r.name}: ${res.ok ? "ok" : "FAILED"}${res.ok ? "" : r.on_fail === "need" ? " (left a need)" : " (see sessions.jsonl)"}`);
      if (!res.ok && r.on_fail === "need") notify(cfg, root, "routine", `Routine ${r.name} failed.`);
    }
    let jobs;
    try { jobs = candidates(cfg, root, { state }).jobs.filter((j) => !skipRun.has(j.key)); } catch (e) { log(`cannot read tasks: ${e.message}`); status({ state: "error", error: e.message }); return 1; }
    const job = flags.task ? jobs.find((j) => j.key === flags.task) : jobs[0];
    if (!job) { log(flags.task ? `task ${flags.task} is not available.` : "no task left to do."); break; }
    if ((state.attempts[job.key] || 0) >= cfg.limits.max_attempts) {
      const why = `task ${job.key} had ${state.attempts[job.key]} sessions without a result`;
      fs.writeFileSync(p.HOLD, `${iso()} ${why}. Look at it, then: autopilot resume ${job.key}\n`);
      log(`HOLD: ${why}.`); notify(cfg, root, "hold", why); status({ state: "hold", job: job.key });
      return 0;
    }
    const c = claim(cfg, root, job.key);
    if (!c.ok) { log(c.taken ? `${job.key} is claimed by ${c.holder.worker}; next.` : `could not claim ${job.key}: ${c.error}`); skipRun.add(job.key); if (!c.taken) break; continue; }

    const attempt = state.attempts[job.key] || 0, round = state.reviewRounds[job.key] || 0;
    const model = flags.model || job.model || "";
    const base = state.base?.[job.key] || headSha();
    state.base = { ...(state.base || {}), [job.key]: base };
    saveState(p, state);
    log(`session ${sessions + 1}/${max}: ${job.key} ${job.title}${model ? ` [${model}]` : ""}${attempt ? ` (attempt ${attempt + 1})` : ""}${round ? ` (after review round ${round})` : ""}`);
    const b = await session("build", job, buildPrompt(cfg, root, job, { attempt, verifyTail: state.verifyTail[job.key], reviewNotes: state.reviewNotes[job.key] }), model, outcome);
    if (!b) { release(cfg, root, job.key); break; }

    let result = b.r.timedOut ? "TIMEOUT" : b.result || "NONE", opts = { state };
    if (result === "DONE") {
      const v = runVerify(cfg, root);
      opts.verified = v;
      if (v.ok && wantsReview(cfg, job, state)) {
        log(`review: ${job.key}${cfg.review.model ? ` [${cfg.review.model}]` : ""}`);
        const before = `${headSha()}|${git(root, ["status", "--porcelain"]).stdout}`;
        const rv = await session("review", job, buildReviewPrompt(cfg, root, job, base), flags.model || cfg.review.model || "", reviewOutcome);
        if (!rv) { appendJsonl(p.sessions, { ...b.entry, result: "DONE_UNREVIEWED" }); release(cfg, root, job.key); break; }
        if (`${headSha()}|${git(root, ["status", "--porcelain"]).stdout}` !== before) log(`warning: the reviewer changed files in ${job.key}; look at git status.`);
        appendJsonl(p.sessions, { ...rv.entry, result: rv.result ? `REVIEW_${rv.result}` : "REVIEW_NONE" });
        if (rv.result === "CHANGES") { result = "REVIEW_CHANGES"; opts.notes = rv.r.out.split(/^AUTOPILOT REVIEW-CHANGES\b/m)[0].trim().slice(-4000); }
        else if (!rv.result) log(`the reviewer gave no verdict for ${job.key}; the task is accepted on its check alone.`);
      }
    }
    if ((result === "BLOCKED" || result === "GATE") && !openNeeds(p).some((n) => n.job === job.key)) {
      // The session said it is stuck but left no note (some agents cannot run the need command from their sandbox): keep what it wrote.
      const said = b.r.out.split(/^AUTOPILOT (BLOCKED|GATE)\b/m)[0].trim().split("\n").filter((l) => l.trim()).slice(-3).join(" ").slice(-300);
      addNeed(p, `${job.key} stopped (${result.toLowerCase()}): ${said || "the session gave no reason; see its log"}`, job.key);
    }
    const s = settle(cfg, root, job, result, opts);
    if (["DONE", "BLOCKED", "GATE"].includes(s.result)) { const st2 = loadState(p); if (st2.base) { delete st2.base[job.key]; saveState(p, st2); } }
    appendJsonl(p.sessions, { ...b.entry, result: s.result, note: s.note || undefined });
    release(cfg, root, job.key);
    if (s.result === "DONE" && cfg.git.mode === "runner") { const c = commitTask(cfg, root, job); s.note = [s.note, c.note].filter(Boolean).join("; "); if (!c.ok) addNeed(p, `${job.key} is done but autopilot could not commit it (${c.note}): commit it yourself`, job.key); }
    if (s.result === "DONE") { done++; log(`done: ${job.key}${s.note ? ` (${s.note})` : ""}`); }
    else if (s.result === "VERIFY_FAILED") log(`${job.key} said DONE but ${s.note}; it will be retried with the failure shown.`);
    else if (s.result === "REVIEW_CHANGES") log(`${job.key}: ${s.note}; it goes back with the reviewer's points.`);
    else if (s.result === "BLOCKED" || s.result === "GATE") { log(`${job.key}: ${s.result}, waiting for the owner.`); notify(cfg, root, s.result.toLowerCase(), `${job.key} is waiting for you: ${job.title}`); }
    else log(`${job.key}: session ended ${b.r.timedOut ? "by timeout" : `without a result line (exit ${b.r.code})`}; attempt ${attempt + 1}/${cfg.limits.max_attempts}. Log: ${b.entry.log}`);
  }
  log(`autopilot finished: ${done} task(s) done in ${sessions} session(s).`);
  if (!stopping) { status({ state: "idle", done, sessions }); if (sessions) notify(cfg, root, "idle", `Autopilot finished: ${done} task(s) done in ${sessions} session(s).`); }
  return 0;
}

// ------------------------------------------------------------------ summaries

export function summary(root) {
  const cfg = loadConfig(root), p = paths(root);
  const status = readJson(p.status, null);
  const running = !!(status?.pid && pidAlive(status.pid) && ["working", "waiting", "starting"].includes(status.state));
  let next = [], skipped = [], error = null;
  try { const c = candidates(cfg, root); next = c.jobs; skipped = c.skipped; } catch (e) { error = e.message; }
  const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim() : null);
  return {
    root, configured: fs.existsSync(p.config), running, status, hold: read(p.HOLD), stopped: fs.existsSync(p.STOPPED),
    needs: openNeeds(p), next: next.slice(0, 10).map(({ key, title, model }) => ({ key, title, model })), remaining: next.length,
    skipped: skipped.map(({ key, title, why }) => ({ key, title, why })), sessions: readJsonl(p.sessions).slice(-8).reverse(), error,
    claims: cfg.claims.mode, worker: fs.existsSync(p.config) ? workerName(root) : null,
  };
}

export function report(root, sinceMs) {
  const rows = readJsonl(paths(root).sessions).filter((s) => Date.parse(s.at) >= sinceMs);
  const by = {};
  for (const r of rows) by[r.result] = (by[r.result] || 0) + 1;
  return {
    since: new Date(sinceMs).toISOString(), sessions: rows.length, by_result: by,
    minutes: Math.round(rows.reduce((a, r) => a + (r.minutes || 0), 0)),
    done: rows.filter((r) => r.result === "DONE").map(({ at, job, title, worker, mode }) => ({ at, job, title, worker, mode })),
    trouble: rows.filter((r) => !["DONE", "LIMIT", "NETWORK", "OK", "REVIEW_OK"].includes(r.result)).map(({ at, job, title, result, note, log }) => ({ at, job, title, result, note, log })),
    open_needs: openNeeds(paths(root)),
  };
}

// ------------------------------------------------------------------ command line

function parseArgs(argv) {
  const flags = {}, rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) { const k = a.slice(2); const v = argv[i + 1]; if (v === undefined || v.startsWith("--")) flags[k] = true; else { flags[k] = v; i++; } }
    else rest.push(a);
  }
  return { flags, rest };
}

const HELP = `Project Autopilot

Set up            init [--force]            write .autopilot/config.json with the defaults and ignore .autopilot/logs/
                  vendor                    copy this script and the Duet guide into .autopilot/ (for cloud sessions)
                  doctor [--probe-auto]     check Node, the claude CLI, git and the config (JSON); probe auto mode
                  routines | routine NAME   list the scheduled project commands, or run one now
Runner            start [--max N]           run in the background
                  run [--max N] [--once] [--task KEY] [--model M] [--allow-sleep]   run in this terminal
                  stop | wake | resume [KEY]
See               status [--json] | plan [--prompt] | report [--days N] | log
Duet (in-session) next [--cloud] [--json]   the next task and its rules
                  claim KEY | release KEY | claims
                  finish KEY done|blocked|gate [--summary "..."] [--no-verify]
Needs             need "<text>" [--job KEY] | needs | done ID
Other             worker | context | help`;

async function main() {
  const [cmd = "help", ...argv] = process.argv.slice(2);
  const { flags, rest } = parseArgs(argv);
  const root = flags.root ? path.resolve(flags.root) : findRoot();
  const p = paths(root), cfg = loadConfig(root);
  const print = (o) => console.log(JSON.stringify(o, null, 2));
  const need = () => { if (!fs.existsSync(p.config)) { console.error(`No .autopilot/config.json in ${root}. Run the setup first (/autopilot:setup, or: autopilot init).`); process.exit(2); } };

  switch (cmd) {
    case "help": console.log(HELP); break;

    case "init": {
      if (fs.existsSync(p.config) && !flags.force) { console.log(`Already set up: ${p.config}`); break; }
      writeJson(p.config, DEFAULTS);
      const gi = path.join(root, ".gitignore"), line = ".autopilot/logs/";
      const cur = fs.existsSync(gi) ? fs.readFileSync(gi, "utf8") : "";
      if (!cur.split(/\r?\n/).includes(line)) fs.writeFileSync(gi, cur + (cur && !cur.endsWith("\n") ? "\n" : "") + line + "\n");
      console.log(`Wrote ${p.config} and added ${line} to .gitignore.`);
      break;
    }

    case "vendor": {
      need();
      const bin = path.join(p.dir, "bin");
      fs.mkdirSync(bin, { recursive: true });
      if (path.resolve(SELF) !== path.resolve(bin, "autopilot.mjs")) fs.copyFileSync(SELF, path.join(bin, "autopilot.mjs"));
      const guide = path.join(path.dirname(SELF), "..", "references", "duet.md");
      if (fs.existsSync(guide)) fs.copyFileSync(guide, path.join(p.dir, "DUET.md"));
      console.log(`Copied the script to .autopilot/bin/autopilot.mjs${fs.existsSync(guide) ? " and the guide to .autopilot/DUET.md" : ""}. Commit both so cloud sessions get them.`);
      break;
    }

    case "doctor": {
      const v = (c, a) => { const r = spawnSync(c, a, { encoding: "utf8", shell: process.platform === "win32" }); return r.status === 0 ? (r.stdout || r.stderr).trim().split("\n")[0] : null; };
      const claudeCmd = Array.isArray(cfg.claude.command) ? cfg.claude.command[0] : cfg.claude.command;
      const checks = [
        { name: "node", ok: Number(process.versions.node.split(".")[0]) >= 18, detail: process.version },
        cfg.agent.type === "claude"
          ? { name: "claude-cli", ok: !!v(claudeCmd, ["--version"]), detail: v(claudeCmd, ["--version"]) || "not found: the runner needs it; Duet sessions do not" }
          : (() => { const exe = sessionCommand(cfg).cmd[0], ver = v(exe, ["--version"]); return { name: "agent-cli", ok: !!ver, detail: ver ? `${cfg.agent.type}: ${ver}` : `${exe} not found: the runner needs it (agent.type is ${cfg.agent.type})` }; })(),
        { name: "git", ok: git(root, ["rev-parse", "--is-inside-work-tree"]).status === 0, detail: v("git", ["--version"]) || "not a git repository" },
        { name: "config", ok: fs.existsSync(p.config) && !validate(cfg, root).length, detail: fs.existsSync(p.config) ? validate(cfg, root).join("; ") || "valid" : "not set up" },
      ];
      if (flags["probe-auto"] && cfg.agent.type !== "claude") checks.push({ name: "auto-mode", ok: false, detail: `auto mode is a Claude Code permission mode; agent.type is ${cfg.agent.type}` });
      else if (flags["probe-auto"]) {
        const r = spawnSync(claudeCmd, [...(Array.isArray(cfg.claude.command) ? cfg.claude.command.slice(1) : []), "-p", "--permission-mode", "auto", "--output-format", "text", "--tools", ""], { input: "Reply with the single word OK.", encoding: "utf8", timeout: 120_000, cwd: os.tmpdir(), shell: process.platform === "win32" && !Array.isArray(cfg.claude.command) });
        const ok = r.status === 0 && /\bOK\b/i.test(r.stdout || "");
        checks.push({ name: "auto-mode", ok, detail: ok ? "this account can run sessions in auto mode" : `auto mode did not answer: ${`${r.stderr || ""}${r.stdout || ""}`.trim().split("\n")[0].slice(0, 200) || "no output"}` });
      }
      if (cfg.agent.type !== "claude" && cfg.git.mode === "commit") checks.push({ name: "git-mode", ok: false, detail: `${cfg.agent.type} sessions are usually not allowed to commit from their sandbox: set git.mode to "runner" so autopilot commits after its check` });
      if (cfg.tasks.source === "github") checks.push({ name: "github-cli", ok: !!v("gh", ["auth", "status"]), detail: v("gh", ["--version"]) || "gh not found or not signed in" });
      if (cfg.claims.mode !== "off") checks.push({ name: "claims-remote", ok: git(root, ["ls-remote", "--exit-code", cfg.claims.remote, "HEAD"]).status === 0, detail: cfg.claims.remote });
      let tasks = null; try { tasks = fs.existsSync(p.config) ? candidates(cfg, root).jobs.length : null; } catch (e) { checks.push({ name: "tasks", ok: false, detail: e.message }); }
      print({ root, checks, tasks_ready: tasks, agent: cfg.agent.type, permission_mode: cfg.agent.type === "claude" ? cfg.claude.permission_mode : null });
      break;
    }

    case "run": need(); process.exit(await run(root, flags));

    case "start": {
      need();
      const s = summary(root);
      if (s.running) { console.log(`Autopilot is already running (pid ${s.status.pid}).`); break; }
      fs.mkdirSync(p.logs, { recursive: true });
      fs.rmSync(p.STOPPED, { force: true }); fs.rmSync(p.HOLD, { force: true });
      const out = fs.openSync(p.out, "a");
      const args = [SELF, "run", "--root", root, ...Object.entries(flags).filter(([k]) => k !== "root").flatMap(([k, v]) => (v === true ? [`--${k}`] : [`--${k}`, String(v)]))];
      const child = spawn(process.execPath, args, { cwd: root, detached: true, stdio: ["ignore", out, out], windowsHide: true });
      child.unref();
      console.log(`Autopilot started in the background (pid ${child.pid}). Log: ${path.relative(root, p.out)}`);
      break;
    }

    case "stop": {
      need();
      fs.mkdirSync(p.logs, { recursive: true });
      fs.writeFileSync(p.STOPPED, iso() + "\n");
      const s = readJson(p.status, null);
      if (s?.pid && pidAlive(s.pid)) {
        try { process.kill(s.pid, "SIGTERM"); } catch {}
        for (let i = 0; i < 25 && pidAlive(s.pid); i++) await new Promise((r) => setTimeout(r, 200));
        if (pidAlive(s.pid)) killTree(s.pid);
        console.log(`Autopilot stopped (pid ${s.pid}). The session in progress was ended; its work so far is in the working tree.`);
      } else console.log("Autopilot was not running. It stays stopped until you start it again.");
      break;
    }

    case "wake": need(); fs.mkdirSync(p.logs, { recursive: true }); fs.writeFileSync(p.WAKE, iso() + "\n"); console.log("Wake requested: a waiting autopilot tries again within about 15 seconds."); break;

    case "resume": {
      need();
      fs.rmSync(p.HOLD, { force: true });
      const st = loadState(p);
      if (rest[0]) for (const k of ["attempts", "blocked", "verifyTail", "reviewNotes", "reviewRounds"]) delete st[k][rest[0]];
      else st.attempts = {};
      saveState(p, st);
      console.log(rest[0] ? `Cleared HOLD and the blocked/attempt marks of ${rest[0]}.` : "Cleared HOLD and all attempt counts. Start the autopilot again to continue.");
      break;
    }

    case "status": {
      const s = summary(root);
      if (flags.json) { print(s); break; }
      if (!s.configured) { console.log(`Autopilot is not set up in ${root}.`); break; }
      console.log(`Autopilot: ${s.running ? `running (pid ${s.status.pid}), ${s.status.state}${s.status.job ? ` on ${s.status.job}` : ""}${s.status.until ? ` until ${new Date(s.status.until).toLocaleTimeString()}` : ""}` : "not running"}`);
      if (s.hold) console.log(`HOLD: ${s.hold}`);
      if (s.stopped) console.log("Stopped by the owner.");
      if (s.error) console.log(`Tasks: ${s.error}`);
      console.log(`Tasks ready: ${s.remaining}${s.next.length ? "\n" + s.next.slice(0, 5).map((j) => `  ${j.key}  ${j.title}`).join("\n") : ""}`);
      if (s.skipped.length) console.log(`Skipped: ${s.skipped.length}\n` + s.skipped.slice(0, 5).map((j) => `  ${j.key}  ${j.why}`).join("\n"));
      if (s.needs.length) console.log(`Waiting for you: ${s.needs.length}\n` + s.needs.map((n) => `  ${n.id}  ${n.text}${n.job ? `  [${n.job}]` : ""}`).join("\n"));
      if (s.sessions.length) console.log("Last sessions:\n" + s.sessions.slice(0, 5).map((x) => `  ${x.at.slice(0, 16).replace("T", " ")}  ${String(x.result).padEnd(13)} ${x.job}  ${x.minutes ?? "?"} min`).join("\n"));
      break;
    }

    case "plan": {
      need();
      const c = candidates(cfg, root, { cloud: !!flags.cloud });
      if (flags.prompt) { console.log(c.jobs[0] ? buildPrompt(cfg, root, c.jobs[0]) : "No task ready."); break; }
      print({ ready: c.jobs.map(({ key, title, model }) => ({ key, title, model })), skipped: c.skipped.map(({ key, title, why }) => ({ key, title, why })) });
      break;
    }

    case "report": need(); print(report(root, Date.now() - Number(flags.days || 1) * 86_400_000)); break;

    case "log": need(); console.log(fs.existsSync(p.out) ? fs.readFileSync(p.out, "utf8").split("\n").slice(-Number(flags.lines || 40)).join("\n") : "No log yet."); break;

    case "routines": {
      need();
      const st = loadState(p);
      print(cfg.routines.map((r) => ({ name: r.name, command: r.command, every_hours: r.every_hours, on_fail: r.on_fail || "log", last: st.routines[r.name] || null, due: routinesDue(cfg, st).includes(r) })));
      break;
    }
    case "routine": {
      need();
      const r = cfg.routines.find((x) => x.name === rest[0]);
      if (!r) { console.error(`No routine "${rest[0]}". Known: ${cfg.routines.map((x) => x.name).join(", ") || "none"}`); process.exit(2); }
      const res = runRoutine(cfg, root, r, loadState(p));
      console.log(`${r.name}: ${res.ok ? "ok" : "FAILED"}\n${res.tail}`);
      process.exit(res.ok ? 0 : 1);
    }

    case "next": {
      need();
      const st = loadState(p);
      const job = candidates(cfg, root, { cloud: !!flags.cloud, state: st }).jobs[0];
      if (!job) { console.log(flags.json ? "null" : "No task ready."); process.exit(flags.json ? 0 : 3); }
      const info = { key: job.key, title: job.title, details: job.details || "", attempt: (st.attempts[job.key] || 0) + 1, verify: cfg.verify.command, rules: rulesFor(cfg, root, job), instructions: fs.existsSync(p.instructions) ? fs.readFileSync(p.instructions, "utf8").trim() : "" };
      if (flags.json) print(info);
      else console.log(`Next task: ${info.key}\n${info.title}${info.details ? `\n\n${info.details}` : ""}\n\nRules:\n${info.rules.map((r) => `- ${r}`).join("\n")}${info.instructions ? `\n\nProject instructions:\n${info.instructions}` : ""}\n\nThen: claim ${info.key} → do it → finish ${info.key} done|blocked|gate`);
      break;
    }

    case "claim": {
      need();
      const c = claim(cfg, root, rest[0]);
      if (c.ok) console.log(c.mode === "off" ? `Claims are off: ${rest[0]} is yours.` : `Claimed ${rest[0]} as ${c.worker}.`);
      else { console.error(c.taken ? `${rest[0]} is held by ${c.holder.worker} since ${c.holder.at}. Take another task.` : `Could not claim: ${c.error}`); process.exit(c.taken ? 3 : 1); }
      break;
    }
    case "release": need(); console.log(release(cfg, root, rest[0]) ? `Released ${rest[0]}.` : `Nothing to release for ${rest[0]}.`); break;
    case "claims": need(); print(listClaims(cfg, root)); break;

    case "finish": {
      need();
      const [key, how] = rest;
      const result = { done: "DONE", blocked: "BLOCKED", gate: "GATE" }[how];
      if (!key || !result) { console.error("Usage: finish KEY done|blocked|gate [--summary \"...\"] [--no-verify]"); process.exit(2); }
      const job = loadTasks(cfg, root).find((t) => t.key === key) || { key, title: flags.summary || key };
      const s = settle(cfg, root, job, result, { skipVerify: !!flags["no-verify"] });
      if (s.result === "VERIFY_FAILED") { console.error(`Not finished: ${s.note}. Fix it and run finish again.\n${s.tail}`); process.exit(1); }
      appendJsonl(p.sessions, { at: iso(), mode: "duet", worker: workerName(root), job: key, title: job.title, result: s.result, note: flags.summary || s.note || undefined });
      release(cfg, root, key);
      console.log(`${key}: ${s.result}${s.note ? ` (${s.note})` : ""}. Claim released.`);
      break;
    }

    case "need": need(); if (!rest[0]) { console.error('Usage: need "<what the owner must do or decide>" [--job KEY]'); process.exit(2); } console.log(`Recorded need ${addNeed(p, rest.join(" "), flags.job || null, workerName(root))}.`); break;
    case "needs": need(); { const n = openNeeds(p); if (flags.json) print(n); else console.log(n.length ? n.map((x) => `${x.id}  ${x.at.slice(0, 10)}  ${x.text}${x.job ? `  [${x.job}]` : ""}`).join("\n") : "Nothing is waiting for you."); } break;
    case "done": need(); console.log(closeNeed(p, rest[0]) ? `Closed ${rest[0]}.` : `No open need ${rest[0]}.`); break;

    case "worker": console.log(workerName(root)); break;

    case "context": {
      if (!fs.existsSync(p.config)) break;
      const s = summary(root);
      console.log(`Project Autopilot is set up here (${cfg.tasks.source} tasks${cfg.tasks.source === "markdown" ? ` in ${cfg.tasks.file}` : ""}): ${s.running ? `running, ${s.status.state}${s.status.job ? ` on ${s.status.job}` : ""}` : s.hold ? "on HOLD" : "not running"}; ${s.remaining} task(s) ready; ${s.needs.length} item(s) waiting for the owner. Skills: /autopilot:status, /autopilot:start, /autopilot:needs, /autopilot:work.`);
      if (s.needs.length) console.log("Waiting for the owner:\n" + s.needs.slice(0, 5).map((n) => `- ${n.text}${n.job ? ` [${n.job}]` : ""}`).join("\n"));
      break;
    }

    default: console.error(`Unknown command "${cmd}".\n\n${HELP}`); process.exit(2);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) main().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
