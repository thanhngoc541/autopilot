# Writing tasks an unattended session can finish

A session works alone, cannot ask anything, and is judged by the project's check. A good task gives it what a capable new teammate would need to finish without a meeting.

## One task = one session

- **One outcome.** "Add CSV export to the orders page", not "improve the orders page". If it needs more than about an hour of focused work or touches unrelated areas, split it.
- **A way to know it is done.** Name the observable result: a test that passes, a command and its expected output, a page that shows X. "Works correctly" cannot be checked.
- **The context that is not in the code.** Why it is wanted, which existing thing to copy, what must not change, where the tricky part is.
- **No hidden decisions.** If a choice belongs to the owner (naming, pricing, wording, a visual), make it in the task, or tag the task `(human)`.

## Format (Markdown source)

```markdown
- [ ] F-12 Add CSV export to the orders page (sonnet)
  Button next to "Filter", exports the rows currently shown, same columns as the table.
  Follow the pattern of the customers export (src/customers/export.ts).
  Done when: `pnpm test orders` passes with a new test for the export.
```

- Start with an id when the project uses them (`F-12`, `[api-3]`, `#42`); otherwise a short hash is used.
- Indented lines below the checkbox are the details.
- Tags: `(opus)` / `(sonnet)` / `(haiku)` / `(fable)` / `(model:<id>)` choose the model; `(human)` leaves it for a person; `(local)` keeps it off cloud sessions; `(review)` asks for an independent review of that task and `(noreview)` skips it (see `review.mode`).
- Order is priority: the first unticked box is done first.

## Tasks to keep away from autopilot (tag `(human)`)

- Anything that deploys, publishes, sends messages to people, spends money or needs an account sign-in.
- Decisions of taste with no reference to copy.
- Work whose result only a person can judge (a visual redesign) unless the task says "prepare for review" and the session ends at a gate.
- Destructive data changes.

## Choosing a model

Repeat-pattern work (another page like the existing ones, a copy change, a small refactor with tests) suits a faster model. New designs, cross-cutting changes and debugging suit a stronger one. When unsure, leave the tag off and let the project default apply.
