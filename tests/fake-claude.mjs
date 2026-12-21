// Stands in for the claude CLI in tests. Reads the instructions on stdin and behaves as FAKE_MODE says.
import fs from "node:fs";
let text = "";
process.stdin.on("data", (d) => (text += d));
process.stdin.on("end", () => {
  if (/single word OK/.test(text)) return console.log("OK");
  if (/as the reviewer for this project's autopilot/.test(text)) {
    // A review session. FAKE_REVIEW: ok | changes | changes-once | none
    const rkey = (text.match(/The task \(([^)]+)\)/) || [])[1];
    const rc = process.env.FAKE_REVIEW_COUNTER;
    const rn = rc ? Number(fs.existsSync(rc) ? fs.readFileSync(rc, "utf8") : 0) + 1 : 1;
    if (rc) fs.writeFileSync(rc, String(rn));
    const how = process.env.FAKE_REVIEW || "ok";
    if (how === "none") return console.log("Looks fine I think.");
    if (how === "changes" || (how === "changes-once" && rn === 1)) return console.log(`1. src/a.js:3 handles null wrongly.\nAUTOPILOT REVIEW-CHANGES ${rkey}`);
    return console.log(`Correct and complete.\nAUTOPILOT REVIEW-OK ${rkey}`);
  }
  if (process.env.FAKE_PROMPT_LOG) fs.appendFileSync(process.env.FAKE_PROMPT_LOG, text + "\n=====\n");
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
