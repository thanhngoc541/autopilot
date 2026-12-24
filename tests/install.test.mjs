// The installer for agents other than Claude Code: what it writes must be valid Agent Skills with no Claude-only syntax left.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as inst from "../install.mjs";

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "skills-")));
const plugin = inst.readPlugin(REPO);
const front = (file) => fs.readFileSync(file, "utf8").match(/^---\n([\s\S]*?)\n---\n/)[1].split("\n").map((l) => l.split(":")[0]);

test("project install: valid skills, prefixed names, nothing Claude-only left, every referenced file exists", () => {
  const dir = tmp();
  const r = inst.install({ project: dir });
  assert.equal(r.skillsDir, path.join(dir, ".agents", "skills"));
  assert.ok(r.skills.length >= 5);
  for (const name of r.skills) {
    const file = path.join(r.skillsDir, name, "SKILL.md"), text = fs.readFileSync(file, "utf8");
    assert.match(name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(name.length <= 64 && name.startsWith(`${plugin.prefix}-`));
    assert.deepEqual(front(file), ["name", "description"], name);
    assert.match(text, new RegExp(`^---\\nname: ${name}\\n`));
    const description = text.match(/\ndescription: (.*)\n/)[1];
    assert.ok(description.length <= 1024, `${name}: description is ${description.length} characters`);
    assert.doesNotMatch(text, /CLAUDE_PLUGIN_ROOT|\$ARGUMENTS/, name);
    assert.doesNotMatch(text, new RegExp(`/${plugin.prefix}:[a-z]`), name);
    for (const m of text.matchAll(new RegExp(`${r.root}/((?:scripts|references)/[\\w./-]*\\w)`, "g")))
      assert.ok(fs.existsSync(path.join(r.support, m[1])), `${name} points at missing ${m[1]}`);
  }
  assert.equal(r.root, `.agents/${plugin.package}`);
  assert.ok(fs.existsSync(path.join(r.support, "references", "other-agents.md")));
  for (const f of fs.readdirSync(path.join(r.support, "references")))
    assert.doesNotMatch(fs.readFileSync(path.join(r.support, "references", f), "utf8"), /CLAUDE_PLUGIN_ROOT/, f);
  assert.equal(JSON.parse(fs.readFileSync(r.record, "utf8")).version, plugin.version);
});

test("targets and --dir: absolute paths outside a project", () => {
  const dir = tmp();
  const r = inst.install({ dir: path.join(dir, "x", "skills") });
  assert.ok(path.isAbsolute(r.root.replaceAll("/", path.sep)) || /^[A-Za-z]:\//.test(r.root));
  assert.match(fs.readFileSync(path.join(r.skillsDir, r.skills[0], "SKILL.md"), "utf8"), new RegExp(r.root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(inst.plan({ project: dir, target: "gemini" }).skillsDir, path.join(dir, ".gemini", "skills"));
  assert.equal(inst.plan({ target: "agents" }).skillsDir, path.join(os.homedir(), ".agents", "skills"));
});

test("uninstall removes only what was installed", () => {
  const dir = tmp();
  const r = inst.install({ project: dir });
  const other = path.join(r.skillsDir, "someone-elses-skill");
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, "SKILL.md"), "---\nname: someone-elses-skill\ndescription: x\n---\n");
  assert.equal(inst.uninstall({ project: dir, dryRun: true }).removed.length, r.skills.length + 1);
  assert.ok(fs.existsSync(r.support));
  inst.uninstall({ project: dir });
  assert.deepEqual(fs.readdirSync(r.skillsDir), ["someone-elses-skill"]);
  assert.ok(!fs.existsSync(r.support));
  assert.equal(inst.uninstall({ project: dir }).missing, true);
});

test("command line: dry run writes nothing, unknown target is refused, package.json matches the plugin", () => {
  const dir = tmp();
  const run = (...a) => spawnSync(process.execPath, [path.join(REPO, "install.mjs"), ...a], { encoding: "utf8" });
  const dry = run("--project", dir, "--dry-run");
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /Would install/);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(run("--target", "nope").status, 2);
  assert.equal(run("--project", dir).status, 0);
  assert.ok(fs.existsSync(path.join(dir, ".agents", "skills", `${plugin.prefix}-help`, "SKILL.md")));
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO, "package.json"), "utf8"));
  assert.equal(pkg.version, plugin.version);
  assert.equal(pkg.name, plugin.package);
  assert.ok(Object.values(pkg.bin).includes("install.mjs"));
});
