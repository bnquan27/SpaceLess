Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- For unfamiliar features, don't write from scratch. First review relevant open-source projects on GitHub, compare their approaches, then start implementing.
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- No comment in the codebase.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.

## Real app verification

Before claiming a user-facing change works, run the app built from the changed code and perform the affected flow through its real UI with ordinary user actions such as clicks, typing and keyboard shortcuts. Use real records created through the application or its API. An isolated local backend and disposable accounts are fine. Exercise the expected path and relevant edge cases, inspect what appears on screen and report the actions, observed results and evidence. A passing build, unit tests or a successful automation exit alone are insufficient. If blocked, state the blocker and exactly what remains unverified.

Verify desktop UI at the app's default launch size and the user's normal display scale first. Launch without window-size flags or a forced QA scale, including overrides inherited from test helpers. Inspect the original screenshots at full size and report their dimensions. Small windows, resized previews and alternate DPI runs are supplementary checks. For dialogs, check label readability, clipping and click targets, then exercise the primary and cancel actions.

## Brainmaxxing

Before substantive work, read `brain/index.md` and only the notes relevant to the task. Check them against the current code and project rules. Keep blind judges independent. After verification, use `.agents/skills/reflect/SKILL.md` to record new, reusable findings under `brain/` and keep its index current. In Noodle pipelines, leave this to the reflect stage. Keep secrets, transcripts and private reasoning out of notes. Propose changes to skills and automation for review. Run ruminate only when explicitly requested.

## Rust builds

Before each Rust build, check the size of Cargo's target directory (by default, `target/`). If it exceeds 10 GB, remove stale build artifacts before continuing.

## GPUI review continuity

Keep the same judge for each GPUI flow across review rounds. Record the judge's task name or ID. After reporting, the judge ends its turn and stays available. Once fixes and verification are complete, resume that judge with `followup_task` to check each prior finding against fresh evidence. Follow the reassignment and handoff rules in [Vòng giám khảo](docs/gpui-rewrite-prompt.md#vòng-giám-khảo).

## Enforced rules

| Rule | Enforcement |
| --- | --- |
| Keep the workspace body pinned to the viewport. Put screen-wide components in the overlay layer. | `node --test desktop/check-workspace-layout.mjs` in `build-ci.sh` |
| Generate per-test credentials instead of passing literal passwords to Rust login, recovery hashing or password field cases. | `node server/cloudflare-api/check-credentials.mjs` in `build-ci.sh` |
| Route screen grants to the Rust Worker and preserve the legacy ScreenSession alarm in staging builds. | `node --test staging-screen/check-entry.mjs` after `node build.mjs` in `server/cloudflare-api` |
