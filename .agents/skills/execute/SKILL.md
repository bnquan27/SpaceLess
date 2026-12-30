---
name: execute
description: Implement and verify one SpaceLessApp task in its assigned Noodle worktree.
schedule: "For an open, actionable implementation item in the local Inbox."
---

# Execute

Work only in the isolated worktree supplied by Noodle. Read AGENTS.md and relevant brain notes when present. Confirm the task and acceptance checks. Reproduce bugs before fixing them. Preserve unrelated changes.

Run the checks for affected code in AGENTS.md. Check the Cargo target size before Rust builds. Inspect the diff and reflect on reusable findings before committing. Only after checks pass, commit the verified task changes and include a final Git trailer "Noodle-Checks: <commands and actual results>" in the last commit. Omit the trailer if checks failed or were blocked. Report blockers. The launcher publishes a separate PR for human review and CI. Do not push, merge, deploy, edit the backlog or claim completion on GitHub.
