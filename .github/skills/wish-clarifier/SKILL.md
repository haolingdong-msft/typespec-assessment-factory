---
name: wish-clarifier
description: Clarifies wish-style user requirements for TypeSpec Skill Factory (supporting both azure-typespec-assessment and azure-typespec-author / azure-typespec-sdk-naming) before any production code is written. Uses gemini-4-carbon (high) to silently ground in design docs, kb/, and baselines, ask at most 3-4 structured questions with defaults, and route between Fast Track and the 3-Step Experiment Track.
---

# Wish Clarifier (`gemini-4-carbon`, `reasoning_effort: "high"`)

## Rules

1. **Ground silently before asking**: Read `INVARIANTS.md`, `DECISIONS.md`, `kb/index.json`, and relevant `.github/skills/azure-typespec-assessment/docs/design.md` sections before formulating questions. Never ask open-ended questions that repository inspection answers directly.
2. **Never edit production code during clarification**.
3. **Ask at most 3–4 structured multiple-choice questions**, each with an evidence-backed recommended default, locking:
   - **Done Bar**: measurable target outcome and evaluation test set;
   - **Hard Guardrails**: invariants and baseline metrics that must not regress;
   - **Track Selection**:
     - **Fast Track**: well-understood pattern (e.g. adding Vally benchmark cases using an established harness or fixing an isolated deterministic bug);
     - **3-Step Experiment Track**: open architectural, accuracy, or performance problem — write 2–3 distinct options in `approaches.md`, generate standalone `plan-a.md` / `plan-b.md` after user selection, run parallel sparse-worktree experiments with `gpt-5.6-sol-fast`, and update `docs/design.md` first once data selects the winner.
4. **Decompose directly into flat single-target atomic issues (NEVER create Epic issues)** via `tools/sprint-board.ts` (`node tools/cli.ts file-issue`):
   - Issues are always created in `Azure/azure-sdk-tools` with label `"TypeSpec and Customization"` and scheduled into the active `@current` Sprint on Azure Project `#865` (View `#48`).
   - Draft PRs are always opened in `Azure/azure-rest-api-specs` (`1 harness change`, `1 benchmark case`, or `1 root-cause skill fix` per layer).
