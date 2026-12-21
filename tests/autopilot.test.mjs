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
  cli(root, ["need", "choose the colour", "--job", "F-1"]);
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
