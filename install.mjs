#!/usr/bin/env node
// Installs this plugin's skills for coding agents other than Claude Code (Codex, Gemini CLI, Grok Build, and any
// agent that reads Agent Skills from a skills folder). Claude Code users do not need this: use /plugin install.
//
//   node install.mjs                  install for the current user, into ~/.agents/skills
//   node install.mjs --project [DIR]  install into DIR/.agents/skills (default: the current folder), to commit with the repo
//   node install.mjs --target gemini  use that agent's own folder instead (agents | codex | gemini | grok | claude)
//   node install.mjs --dir PATH       install into this skills folder
//   node install.mjs --uninstall      remove what an earlier run installed (same --user/--project/--target/--dir)
//   node install.mjs --dry-run        show what would be written
//
// No dependencies. Node 18 or newer. The same file ships in every plugin repo of this author.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Where each agent looks for skills, relative to the home folder (user) or the project folder. */
export const TARGETS = {
  agents: ".agents/skills", // shared location read by Codex and Gemini CLI
  codex: ".codex/skills",
  gemini: ".gemini/skills",
  grok: ".grok/skills",
  claude: ".claude/skills", // standalone skills, for people who do not want the plugin
};

export function readPlugin(repo = HERE) {
  const market = JSON.parse(fs.readFileSync(path.join(repo, ".claude-plugin", "marketplace.json"), "utf8"));
  const entry = market.plugins[0];
  const dir = path.resolve(repo, entry.source);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, ".claude-plugin", "plugin.json"), "utf8"));
  return { package: market.name, prefix: manifest.name, version: manifest.version, dir };
}

const posix = (p) => p.split(path.sep).join("/");

/** Rewrite Claude Code specifics in a skill or reference file so another agent can follow it. */
export function portable(text, { prefix, root }) {
  return text
    .replaceAll("${CLAUDE_PLUGIN_ROOT}", root)
    .replace(new RegExp(`/${prefix}:([a-z][a-z0-9-]*)`, "g"), `${prefix}-$1`)
    .replaceAll("`$ARGUMENTS`", "what the user asked for")
    .replaceAll("$ARGUMENTS", "what the user asked for");
}

/** A SKILL.md for other agents: name carries the plugin prefix, Claude-only frontmatter keys are dropped, a note is added. */
export function portableSkill(text, { prefix, skill, root }) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) throw new Error(`skill ${skill}: no frontmatter`);
  const front = m[1].split(/\r?\n/).filter((l) => !/^(argument-hint|allowed-tools|model|disable-model-invocation|user-invocable)\s*:/.test(l))
    .map((l) => (/^name\s*:/.test(l) ? `name: ${prefix}-${skill}` : l));
  const note = `> Installed for an agent other than Claude Code. Once per session, read \`${root}/references/other-agents.md\`: it says what differs here (how skills are called, connectors, schedules).`;
  return `---\n${portable(front.join("\n"), { prefix, root })}\n---\n\n${note}\n\n${portable(m[2].replace(/^\s+/, ""), { prefix, root })}`;
}

function copyTree(from, to, transform, written, dry) {
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (e.name === "__pycache__" || e.name === ".DS_Store") continue;
    const src = path.join(from, e.name), dst = path.join(to, e.name);
    if (e.isDirectory()) copyTree(src, dst, transform, written, dry);
    else {
      written.push(dst);
      if (dry) continue;
      fs.mkdirSync(to, { recursive: true });
      if (/\.(md|txt)$/i.test(e.name)) fs.writeFileSync(dst, transform(fs.readFileSync(src, "utf8")));
      else fs.copyFileSync(src, dst);
    }
  }
}

export function plan(opts = {}) {
  const plugin = readPlugin(opts.repo);
  const base = opts.project ? path.resolve(opts.project) : os.homedir();
  const skillsDir = opts.dir ? path.resolve(opts.dir) : path.join(base, TARGETS[opts.target || "agents"]);
  const support = path.join(path.dirname(skillsDir), plugin.package);
  // A project install is committed with the repository, so its paths are relative to the project folder.
  const root = opts.project && !opts.dir ? posix(path.relative(base, support)) : posix(support);
  return { plugin, base, skillsDir, support, root, record: path.join(support, "install.json") };
}

export function install(opts = {}) {
  const p = plan(opts), dry = !!opts.dryRun, written = [], skills = [];
  const ctx = { prefix: p.plugin.prefix, root: p.root };
  for (const part of ["scripts", "references"]) {
    const from = path.join(p.plugin.dir, part);
    if (fs.existsSync(from)) copyTree(from, path.join(p.support, part), (t) => portable(t, ctx), written, dry);
  }
  const from = path.join(p.plugin.dir, "skills");
  for (const skill of fs.readdirSync(from).sort()) {
    const dir = path.join(from, skill);
    if (!fs.existsSync(path.join(dir, "SKILL.md"))) continue;
    const name = `${p.plugin.prefix}-${skill}`, to = path.join(p.skillsDir, name);
    skills.push(name);
    copyTree(dir, to, (t) => portable(t, ctx), written, dry);
    if (!dry) fs.writeFileSync(path.join(to, "SKILL.md"), portableSkill(fs.readFileSync(path.join(dir, "SKILL.md"), "utf8"), { ...ctx, skill }));
  }
  if (!dry) fs.writeFileSync(p.record, JSON.stringify({ package: p.plugin.package, version: p.plugin.version, skillsDir: posix(p.skillsDir), skills, installed: new Date().toISOString() }, null, 2) + "\n");
  return { ...p, skills, files: written.length };
}

/** Remove only what the record of an earlier install lists: the skill folders with this plugin's prefix, and the support folder. */
export function uninstall(opts = {}) {
  const p = plan(opts);
  if (!fs.existsSync(p.record)) return { ...p, removed: [], missing: true };
  const rec = JSON.parse(fs.readFileSync(p.record, "utf8")), removed = [];
  for (const name of rec.skills || []) {
    if (!name.startsWith(`${p.plugin.prefix}-`) || name.includes("/") || name.includes("\\") || name.includes("..")) continue;
    const dir = path.join(p.skillsDir, name);
    if (fs.existsSync(path.join(dir, "SKILL.md"))) { if (!opts.dryRun) fs.rmSync(dir, { recursive: true }); removed.push(dir); }
  }
  if (!opts.dryRun) fs.rmSync(p.support, { recursive: true });
  removed.push(p.support);
  return { ...p, removed };
}

function parse(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => (argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : undefined);
    if (a === "--project") o.project = next() || process.cwd();
    else if (a === "--user") o.project = undefined;
    else if (a === "--target") o.target = next();
    else if (a === "--dir") o.dir = next();
    else if (a === "--uninstall") o.uninstall = true;
    else if (a === "--dry-run") o.dryRun = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else if (a !== "install") { console.error(`Unknown option: ${a}`); process.exit(2); }
  }
  return o;
}

function main() {
  const o = parse(process.argv.slice(2));
  const plugin = readPlugin();
  if (o.help) {
    console.log(`Install ${plugin.package} ${plugin.version} for agents other than Claude Code.

  node install.mjs                  for the current user, into ~/${TARGETS.agents}
  node install.mjs --project [DIR]  into DIR/${TARGETS.agents} (default: this folder)
  node install.mjs --target NAME    ${Object.keys(TARGETS).join(" | ")}
  node install.mjs --dir PATH       into this skills folder
  node install.mjs --uninstall      remove an earlier install
  node install.mjs --dry-run        show what would be written

Claude Code: /plugin marketplace add, then /plugin install (see the README).`);
    return;
  }
  if (o.target && !TARGETS[o.target]) { console.error(`Unknown target "${o.target}". Use one of: ${Object.keys(TARGETS).join(", ")}`); process.exit(2); }
  if (o.uninstall) {
    const r = uninstall(o);
    if (r.missing) { console.error(`Nothing to remove: no install record at ${r.record}`); process.exit(1); }
    console.log(`${o.dryRun ? "Would remove" : "Removed"}:\n${r.removed.map((d) => `  ${d}`).join("\n")}`);
    return;
  }
  const r = install(o);
  console.log(`${o.dryRun ? "Would install" : "Installed"} ${r.plugin.package} ${r.plugin.version}: ${r.skills.length} skills, ${r.files} files
  skills:  ${r.skillsDir}
  support: ${r.support}

Skills: ${r.skills.join(", ")}

Next: start a new session of your agent and ask for "${r.plugin.prefix}-help" or "${r.plugin.prefix}-setup".
What differs from Claude Code: ${path.join(r.support, "references", "other-agents.md")}`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) main();
