# Changelog

## 0.2.1
- The repository and marketplace are now called `autopilot` (was `project-autopilot`). Install with `autopilot@autopilot`. If you installed the old name, remove it and install again.

## 0.2.0
- **Independent review.** `review.mode` (`all` or `tagged`): a fresh session reads each finished task's diff and either approves it or sends it back with numbered points. Capped by `review.max_rounds`; tags `(review)` and `(noreview)` per task.
- **Routines.** `routines`: project commands run between tasks on an interval, without a model. A failure can leave a need for the owner. `autopilot routines`, `autopilot routine <name>`.
- **Auto-mode probe.** `autopilot doctor --probe-auto` tests whether the account can run sessions in auto mode; setup uses it to recommend a permission mode.
- A task that said DONE but failed its check or its review is reopened (its box is unticked).

## 0.1.0
- First release. Background runner (one headless session per task, check after every task, usage-limit waiting with early resume, retries, HOLD, needs for the owner), Duet mode for Claude Duet and cloud sessions (`next` / `claim` / `finish` / `release`, vendored script and guide), atomic claims for several workers, tasks from Markdown, a command or GitHub issues, and skills for setup, start, stop, status, needs, report, add-task, work, customize and help.
