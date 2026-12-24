import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as ap from "../plugins/autopilot/scripts/autopilot.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, "..", "plugins", "autopilot", "scripts", "autopilot.mjs");
const FAKE = path.join(HERE, "fake-claude.mjs");

function project(roadmap, config = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "autopilot-")));
  fs.writeFileSync(path.join(root, "ROADMAP.md"), roadmap);
  fs.mkdirSync(path.join(root, ".autopilot"));
  fs.writeFileSync(path.join(root, ".autopilot", "config.json"), JSON.stringify(ap.merge({ claude: { command: [process.execPath, FAKE] }, keep_awake: false, limits: { probe_min: 0 } }, config)));
  return root;
}
const cli = (root, args, env = {}) => spawnSync(process.execPath, [SCRIPT, ...args, "--root", root], { encoding: "utf8", env: { ...process.env, AUTOPILOT_WORKER: "tester", AUTOPILOT_TEST_WAIT_MS: "50", ...env } });
const sessions = (root) => fs.readFileSync(path.join(root, ".autopilot", "logs", "sessions.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));

test("markdown tasks: keys, tags, sections, details", () => {
  const md = "# Plan\n- [x] done already\n- [ ] F-12 add login (opus)\n  must keep the old cookie\n- [ ] [api-3] rate limiting\n- [ ] write docs (human)\n- [ ] check on device (local)\n## Later\n- [ ] not now\n";
  const all = ap.parseMarkdownTasks(md);
  assert.deepEqual(all.map((t) => t.key).slice(0, 2), ["F-12", "api-3"]);
  assert.equal(all[0].model, "opus");
  assert.equal(all[0].title, "F-12 add login");
  assert.equal(all[0].details, "must keep the old cookie");
  assert.ok(all[2].human && all[3].local);
  assert.match(all[4].key, /^t-[0-9a-f]{8}$/);
  assert.deepEqual(ap.parseMarkdownTasks(md, "later").map((t) => t.title), ["not now"]);
  assert.equal(ap.parseMarkdownTasks("## A\n- [ ] one\n### Sub\n- [ ] two\n## B\n- [ ] three\n", "A").length, 2);
});

test("ticking a task changes only its line", () => {
  const md = "- [ ] one\n- [ ] two\n";
  assert.equal(ap.tickMarkdown(md, "- [ ] two"), "- [ ] one\n- [x] two\n");
  assert.equal(ap.tickMarkdown(md, "- [ ] three"), null);
});

test("usage-limit messages give a wait; other text does not", () => {
  const now = new Date(2026, 0, 10, 13, 0, 0);
  assert.equal(ap.limitWait("All tests pass.", { now }), null);
  assert.equal(ap.limitWait("usage limit reached. resets at 3pm", { now, marginMs: 0 }), 2 * 3600_000);
  assert.equal(ap.limitWait("limit will reset at 09:30", { now, marginMs: 0 }), 20.5 * 3600_000);
  assert.equal(ap.limitWait(`Claude AI usage limit reached|${Math.floor(now.getTime() / 1000) + 600}`, { now, marginMs: 0 }), 600_000);
  assert.equal(ap.limitWait("You are out of extra usage.", { now, fallbackMin: 7 }), 7 * 60_000);
  assert.ok(ap.limitWait("weekly limit reached, resets Jan 12 at 9am", { now, marginMs: 0 }) > 40 * 3600_000);
});

test("the result line must start a line and the last one wins", () => {
  assert.equal(ap.outcome("say AUTOPILOT DONE x in the middle"), null);
  assert.equal(ap.outcome("AUTOPILOT BLOCKED a\nmore\nAUTOPILOT DONE a\n"), "DONE");
  assert.equal(ap.outcome("nothing"), null);
});

test("config validation and merge", () => {
  const root = project("- [ ] a\n");
  assert.deepEqual(ap.validate(ap.loadConfig(root), root), []);
  const bad = ap.merge(ap.DEFAULTS, { tasks: { source: "jira" }, claude: { permission_mode: "yolo" } });
  assert.equal(ap.validate(bad, root).length, 2);
  assert.equal(ap.merge({ a: { b: 1, c: 2 } }, { a: { c: 3 } }).a.b, 1);
});

test("the prompt carries the task, the rules and the project's own instructions", () => {
  const root = project("- [ ] F-1 add a thing\n", { verify: { command: "npm test" }, never: ["touch the billing module"], git: { push: true } });
  fs.writeFileSync(path.join(root, ".autopilot", "instructions.md"), "Use pnpm, not npm.");
  const cfg = ap.loadConfig(root);
  const job = ap.candidates(cfg, root).jobs[0];
  const text = ap.buildPrompt(cfg, root, job, { attempt: 1 });
  for (const s of ["(F-1): F-1 add a thing", "npm test", "touch the billing module", "then push without force", "Use pnpm, not npm.", "attempt 2", "AUTOPILOT DONE F-1", 'need "<'])
    assert.ok(text.includes(s), s);
});

test("runner: does every task, ticks the boxes, logs each session", () => {
  const root = project("- [ ] F-1 first\n- [ ] F-2 second\n- [ ] ask the boss (human)\n");
  const r = cli(root, ["run"]);
  assert.equal(r.status, 0, r.stderr);
  const md = fs.readFileSync(path.join(root, "ROADMAP.md"), "utf8");
  assert.ok(md.includes("- [x] F-1 first") && md.includes("- [x] F-2 second") && md.includes("- [ ] ask the boss"));
  assert.deepEqual(sessions(root).map((s) => `${s.job} ${s.result}`), ["F-1 DONE", "F-2 DONE"]);
  assert.match(cli(root, ["status"]).stdout, /not running/);
});

test("runner: a session that ticks the box itself is still done once", () => {
  const root = project("- [ ] F-1 first\n");
  assert.equal(cli(root, ["run"], { FAKE_MODE: "tick" }).status, 0);
  assert.deepEqual(sessions(root).map((s) => s.result), ["DONE"]);
});

test("runner: waits out a usage limit and then finishes the task", () => {
  const root = project("- [ ] F-1 first\n");
  const r = cli(root, ["run"], { FAKE_MODE: "limit-once", FAKE_COUNTER: path.join(root, "count") });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /usage limit: waiting/);
  assert.deepEqual(sessions(root).map((s) => s.result), ["LIMIT", "DONE"]);
});

test("runner: sessions without a result put the task on HOLD after max_attempts", () => {
  const root = project("- [ ] F-1 first\n", { limits: { max_attempts: 2 } });
  cli(root, ["run"], { FAKE_MODE: "nomarker" });
  assert.deepEqual(sessions(root).map((s) => s.result), ["NONE", "NONE"]);
  assert.ok(fs.existsSync(path.join(root, ".autopilot", "logs", "HOLD")));
  assert.match(cli(root, ["status"]).stdout, /HOLD/);
  cli(root, ["resume", "F-1"]);
  assert.ok(!fs.existsSync(path.join(root, ".autopilot", "logs", "HOLD")));
});

test("runner: a blocked task is skipped and the next one is done", () => {
  const root = project("- [ ] F-1 first\n- [ ] F-2 second\n");
  cli(root, ["run", "--once"], { FAKE_MODE: "blocked" });
  cli(root, ["run"]);
  assert.deepEqual(sessions(root).map((s) => `${s.job} ${s.result}`), ["F-1 BLOCKED", "F-2 DONE"]);
  const plan = JSON.parse(cli(root, ["plan"]).stdout);
  assert.equal(plan.skipped[0].key, "F-1");
  const id = cli(root, ["needs"]).stdout.trim().split(/\s+/)[0];
  assert.match(cli(root, ["done", id]).stdout, /Closed/);
  assert.equal(JSON.parse(cli(root, ["plan"]).stdout).ready[0].key, "F-1");
});

test("runner: a failing check turns DONE into a retry that shows the failure", () => {
  const root = project("- [ ] F-1 first\n", { verify: { command: `"${process.execPath}" -e "console.log('2 tests failed'); process.exit(1)"` }, limits: { max_attempts: 2 } });
  cli(root, ["run", "--once"]);
  assert.deepEqual(sessions(root).map((s) => s.result), ["VERIFY_FAILED"]);
  const cfg = ap.loadConfig(root), st = ap.loadState(ap.paths(root));
  assert.ok(ap.buildPrompt(cfg, root, ap.candidates(cfg, root).jobs[0], { verifyTail: st.verifyTail["F-1"] }).includes("2 tests failed"));
  assert.ok(fs.readFileSync(path.join(root, "ROADMAP.md"), "utf8").includes("- [ ] F-1"));
});

test("duet: next, finish and the local-only tag", () => {
  const root = project("- [ ] F-1 needs my laptop (local)\n- [ ] F-2 pure logic\n");
  const next = JSON.parse(cli(root, ["next", "--cloud", "--json"]).stdout);
  assert.equal(next.key, "F-2");
  assert.ok(next.rules.length > 4);
  assert.equal(cli(root, ["claim", "F-2"]).status, 0);
  assert.match(cli(root, ["finish", "F-2", "done", "--summary", "added the logic"]).stdout, /DONE/);
  assert.ok(fs.readFileSync(path.join(root, "ROADMAP.md"), "utf8").includes("- [x] F-2"));
  assert.equal(sessions(root)[0].mode, "duet");
  assert.equal(cli(root, ["next", "--cloud"]).status, 3);
  assert.equal(JSON.parse(cli(root, ["next", "--json"]).stdout).key, "F-1");
});

test("claims: a second worker cannot take a claimed task", () => {
  const g = (cwd, ...a) => spawnSync("git", a, { cwd, encoding: "utf8" });
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), "autopilot-remote-"));
  g(remote, "init", "-q", "--bare");
  const mk = () => { const root = project("- [ ] F-1 first\n", { claims: { mode: "refs" } }); g(root, "init", "-q"); g(root, "remote", "add", "origin", remote); return root; };
  const a = mk(), b = mk();
  assert.equal(cli(a, ["claim", "F-1"], { AUTOPILOT_WORKER: "alice" }).status, 0);
  const second = cli(b, ["claim", "F-1"], { AUTOPILOT_WORKER: "bob" });
  assert.equal(second.status, 3, second.stderr);
  assert.match(second.stderr, /held by alice/);
  assert.equal(cli(a, ["claim", "F-1"], { AUTOPILOT_WORKER: "alice" }).status, 0);
  assert.equal(JSON.parse(cli(b, ["claims"]).stdout)[0].worker, "alice");
  cli(a, ["release", "F-1"], { AUTOPILOT_WORKER: "alice" });
  assert.equal(cli(b, ["claim", "F-1"], { AUTOPILOT_WORKER: "bob" }).status, 0);
});

test("init, doctor, report and context", () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "autopilot-new-")));
  assert.equal(cli(root, ["context"]).stdout, "");
  cli(root, ["init"]);
  assert.ok(fs.readFileSync(path.join(root, ".gitignore"), "utf8").includes(".autopilot/logs/"));
  fs.writeFileSync(path.join(root, "ROADMAP.md"), "- [ ] one\n");
  const d = JSON.parse(cli(root, ["doctor"]).stdout);
  assert.equal(d.tasks_ready, 1);
  assert.ok(d.checks.find((c) => c.name === "node").ok);
  assert.match(cli(root, ["context"]).stdout, /1 task\(s\) ready/);
  assert.equal(JSON.parse(cli(root, ["report"]).stdout).sessions, 0);
  cli(root, ["vendor"]);
  assert.ok(fs.existsSync(path.join(root, ".autopilot", "bin", "autopilot.mjs")));
});

test("review: tags, verdict line, untick", () => {
  assert.equal(ap.taskFromText("add login (review)").review, true);
  assert.equal(ap.taskFromText("fix typo (noreview)").review, false);
  assert.equal(ap.taskFromText("plain").review, null);
  assert.equal(ap.taskFromText("add login (review) (sonnet)").title, "add login");
  assert.equal(ap.reviewOutcome("fine\nAUTOPILOT REVIEW-OK T-1"), "OK");
  assert.equal(ap.reviewOutcome("1. bug\nAUTOPILOT REVIEW-CHANGES T-1\n"), "CHANGES");
  assert.equal(ap.reviewOutcome("I would say AUTOPILOT REVIEW-OK"), null);
  assert.equal(ap.untickMarkdown("- [x] one\n- [x] two\n", "- [ ] two"), "- [x] one\n- [ ] two\n");
  assert.equal(ap.untickMarkdown("- [ ] two\n", "- [ ] two"), null);
  const cfg = ap.merge(ap.DEFAULTS, { review: { mode: "tagged" } });
  const st = { reviewRounds: {} };
  assert.equal(ap.wantsReview(cfg, { key: "a", review: true }, st), true);
  assert.equal(ap.wantsReview(cfg, { key: "a", review: null }, st), false);
  assert.equal(ap.wantsReview(ap.merge(cfg, { review: { mode: "all" } }), { key: "a", review: false }, st), false);
  assert.equal(ap.wantsReview(ap.merge(cfg, { review: { mode: "off" } }), { key: "a", review: true }, st), false);
  assert.equal(ap.wantsReview(cfg, { key: "a", review: true }, { reviewRounds: { a: 2 } }), false);
  assert.ok(ap.validate(ap.merge(ap.DEFAULTS, { review: { mode: "sometimes" } }), os.tmpdir()).some((x) => /review\.mode/.test(x)));
});

test("review: the reviewer is told to judge and change nothing", () => {
  const root = project("- [ ] T-1 add login\n  Done when: tests pass\n", { review: { mode: "all" }, verify: { command: "npm test" } });
  const text = ap.buildReviewPrompt(ap.loadConfig(root), root, ap.loadTasks(ap.loadConfig(root), root)[0], "abc123");
  assert.match(text, /The task \(T-1\): T-1 add login/);
  assert.match(text, /git diff abc123/);
  assert.match(text, /Do not edit, create or delete any file/);
  assert.match(text, /AUTOPILOT REVIEW-CHANGES T-1/);
});

test("runner: an approving review finishes the task", () => {
  const root = project("- [ ] T-1 one\n", { review: { mode: "all" } });
  const r = cli(root, ["run"], { FAKE_MODE: "tick" });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(fs.readFileSync(path.join(root, "ROADMAP.md"), "utf8"), /- \[x\] T-1/);
  assert.deepEqual(sessions(root).map((s) => s.result), ["REVIEW_OK", "DONE"]);
});

test("runner: a review that asks for changes sends the task back with its points, then accepts the fix", () => {
  const root = project("- [ ] T-1 one\n- [ ] T-2 two (noreview)\n", { review: { mode: "all" } });
  const promptLog = path.join(root, "prompts.txt");
  const r = cli(root, ["run"], { FAKE_MODE: "tick", FAKE_REVIEW: "changes-once", FAKE_REVIEW_COUNTER: path.join(root, "rc"), FAKE_PROMPT_LOG: promptLog });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.deepEqual(sessions(root).map((s) => `${s.job}:${s.result}`), ["T-1:REVIEW_CHANGES", "T-1:REVIEW_CHANGES", "T-1:REVIEW_OK", "T-1:DONE", "T-2:DONE"]);
  const prompts = fs.readFileSync(promptLog, "utf8").split("=====");
  assert.doesNotMatch(prompts[0], /A reviewer read the last attempt/);
  assert.match(prompts[1], /A reviewer read the last attempt[\s\S]*handles null wrongly/);
  assert.match(fs.readFileSync(path.join(root, "ROADMAP.md"), "utf8"), /- \[x\] T-1 one\n- \[x\] T-2/);
});

test("runner: review rounds are capped; the task is finished and the owner is told", () => {
  const root = project("- [ ] T-1 one\n", { review: { mode: "all", max_rounds: 2 } });
  const r = cli(root, ["run"], { FAKE_REVIEW: "changes" });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.deepEqual(sessions(root).map((s) => s.result), ["REVIEW_CHANGES", "REVIEW_CHANGES", "REVIEW_CHANGES", "REVIEW_CHANGES", "DONE"]);
  assert.match(cli(root, ["needs"]).stdout, /T-1 was finished after 2 review round/);
});

test("runner: a reviewer without a verdict does not block the task", () => {
  const root = project("- [ ] T-1 one\n", { review: { mode: "all" } });
  const r = cli(root, ["run"], { FAKE_REVIEW: "none" });
  assert.match(r.stdout + r.stderr, /gave no verdict/);
  assert.deepEqual(sessions(root).map((s) => s.result), ["REVIEW_NONE", "DONE"]);
});

test("routines: run when due, not again before the interval, and a failure can leave one need", () => {
  const root = project("- [ ] T-1 one\n- [ ] T-2 two\n", { routines: [
    { name: "health", command: 'node -e "console.log(\'site down\');process.exit(1)"', every_hours: 1, on_fail: "need" },
    { name: "tidy", command: 'node -e "process.exit(0)"', every_hours: 24 },
  ] });
  assert.equal(ap.routinesDue(ap.loadConfig(root), { routines: {} }).length, 2);
  assert.equal(ap.routinesDue(ap.loadConfig(root), { routines: { health: { at: new Date().toISOString() } } }).length, 1);
  assert.ok(ap.validate(ap.merge(ap.DEFAULTS, { routines: [{ name: "x" }] }), root).some((x) => /routines\[0\]/.test(x)));
  const r = cli(root, ["run"]);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const log = sessions(root).map((s) => `${s.mode}:${s.job}:${s.result}`);
  assert.deepEqual(log, ["routine:health:FAILED", "routine:tidy:OK", "runner:T-1:DONE", "runner:T-2:DONE"]);
  assert.match(cli(root, ["needs"]).stdout, /Routine "health" failed: site down/);
  const one = cli(root, ["routine", "health"]);
  assert.equal(one.status, 1);
  assert.equal((cli(root, ["needs"]).stdout.match(/Routine "health"/g) || []).length, 1);
  assert.match(cli(root, ["routines"]).stdout, /"due": false/);
});

test("doctor --probe-auto reports whether auto mode answers", () => {
  const root = project("- [ ] T-1 one\n");
  const d = JSON.parse(cli(root, ["doctor", "--probe-auto"]).stdout);
  assert.equal(d.checks.find((c) => c.name === "auto-mode").ok, true);
  assert.equal(JSON.parse(cli(root, ["doctor"]).stdout).checks.some((c) => c.name === "auto-mode"), false);
});

test("agents: each preset builds its documented command; Claude model tags are not passed to other agents", () => {
  const spec = (agent, o = {}) => { const s = ap.sessionCommand(ap.merge(ap.DEFAULTS, { agent }), { text: "DO IT", ...o }); return { line: [...s.cmd, ...s.args], input: s.input }; };
  assert.deepEqual(spec({ type: "codex" }), { line: ["codex", "exec", "--sandbox", "workspace-write", "-"], input: "DO IT" });
  assert.deepEqual(spec({ type: "codex" }, { model: "gpt-x" }).line, ["codex", "exec", "--sandbox", "workspace-write", "-c", "model=gpt-x", "-"]);
  assert.deepEqual(spec({ type: "codex" }, { model: "opus" }).line, ["codex", "exec", "--sandbox", "workspace-write", "-"]);
  assert.deepEqual(spec({ type: "gemini" }), { line: ["gemini", "--approval-mode", "auto_edit"], input: "DO IT" });
  assert.deepEqual(spec({ type: "antigravity" }, { model: "m" }), { line: ["agy", "--mode", "accept-edits", "--model", "m", "-p", "DO IT"], input: "" });
  assert.deepEqual(spec({ type: "grok" }).line.slice(-2), ["-p", "DO IT"]);
  assert.deepEqual(spec({ type: "custom", command: ["my-agent", "run"], args: ["--quiet"], model_flag: "-m", model: "x" }), { line: ["my-agent", "run", "--quiet", "-m", "x"], input: "DO IT" });
  assert.deepEqual(spec({ type: "custom", command: "a", args: ["--ask", "{prompt}", "--end"], prompt: "arg" }), { line: ["a", "--ask", "DO IT", "--end"], input: "" });
  const claude = ap.sessionCommand(ap.DEFAULTS, { model: "opus", text: "T" });
  assert.deepEqual([...claude.cmd, ...claude.args], ["claude", "-p", "--permission-mode", "acceptEdits", "--output-format", "text", "--model", "opus"]);
  assert.ok(ap.validate(ap.merge(ap.DEFAULTS, { agent: { type: "copilot" } }), os.tmpdir()).some((x) => /agent\.type/.test(x)));
  assert.ok(ap.validate(ap.merge(ap.DEFAULTS, { agent: { type: "custom" } }), os.tmpdir()).some((x) => /agent\.command/.test(x)));
  assert.match("Error: You exceeded your current quota", ap.LIMIT_RE);
  assert.match("429 Too Many Requests", ap.LIMIT_RE);
});

test("runner: another agent with git.mode runner; autopilot commits each finished task itself", () => {
  const root = project("- [ ] T-1 one\n- [ ] second thing\n", { agent: { type: "custom", command: [process.execPath, FAKE] }, git: { mode: "runner" } });
  const g = (...a) => spawnSync("git", a, { cwd: root, encoding: "utf8" });
  g("init", "-q", "-b", "main"); g("config", "user.name", "t"); g("config", "user.email", "t@example.com"); g("config", "commit.gpgsign", "false");
  fs.writeFileSync(path.join(root, ".gitignore"), ".autopilot/logs/\n");
  g("add", "-A"); g("commit", "-q", "-m", "start");
  assert.match(ap.buildPrompt(ap.loadConfig(root), root, ap.loadTasks(ap.loadConfig(root), root)[0]), /autopilot commits them after its check passes/);
  const r = cli(root, ["run"], { FAKE_MODE: "tick" });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const subjects = g("log", "--format=%s").stdout.trim().split("\n");
  assert.equal(subjects.length, 3, subjects.join(" | "));
  assert.equal(subjects[1], "T-1 one");
  assert.match(subjects[0], /^t-[0-9a-f]{8} second thing$/);
  assert.equal(g("status", "--porcelain").stdout, "");
  assert.equal(sessions(root)[0].agent, "custom");
});

test("runner: a session that says BLOCKED without leaving a note still tells the owner why", () => {
  const root = project("- [ ] T-1 one\n");
  cli(root, ["run"], { FAKE_MODE: "blocked" });
  assert.match(cli(root, ["needs"]).stdout, /T-1 stopped \(blocked\): Cannot continue\./);
});

test("doctor names the configured agent and warns when its sessions cannot commit", () => {
  const root = project("- [ ] T-1 one\n", { agent: { type: "custom", command: [process.execPath, FAKE] } });
  const d = JSON.parse(cli(root, ["doctor", "--probe-auto"]).stdout);
  assert.equal(d.agent, "custom");
  assert.ok(d.checks.some((c) => c.name === "agent-cli"));
  assert.equal(d.checks.find((c) => c.name === "git-mode").ok, false);
  assert.equal(d.checks.find((c) => c.name === "auto-mode").ok, false);
});
