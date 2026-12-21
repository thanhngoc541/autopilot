// Stands in for the claude CLI in tests. Reads the instructions on stdin and behaves as FAKE_MODE says.
import fs from "node:fs";
let text = "";
process.stdin.on("data", (d) => (text += d));
process.stdin.on("end", () => {
  if (/single word OK/.test(text)) return console.log("OK");
  const key = (text.match(/in this session \(([^)]+)\)/) || [])[1];
  const mode = process.env.FAKE_MODE || "done";
  const counter = process.env.FAKE_COUNTER;
  const n = counter ? Number(fs.existsSync(counter) ? fs.readFileSync(counter, "utf8") : 0) + 1 : 1;
  if (counter) fs.writeFileSync(counter, String(n));
  if (mode === "limit-once" && n === 1) { console.log("Claude usage limit reached. Your limit will reset at 3pm."); process.exit(1); }
  if (mode === "nomarker") { console.log("I did some things."); return; }
  if (mode === "blocked") { console.log(`Cannot continue.\nAUTOPILOT BLOCKED ${key}`); return; }
  if (mode === "tick") {
    const f = "ROADMAP.md";
    const title = (text.match(/in this session \([^)]+\): (.*)/) || [])[1];
    fs.writeFileSync(f, fs.readFileSync(f, "utf8").split("\n").map((l) => (l.includes(title) ? l.replace("[ ]", "[x]") : l)).join("\n"));
  }
  console.log(`Did the work.\nAUTOPILOT DONE ${key}`);
});
