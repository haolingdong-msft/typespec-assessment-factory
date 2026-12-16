# TypeSpec Assessment Factory

Self-evolving software factory for designing, building, verifying, and benchmarking `.github/skills/azure-typespec-assessment` in `Azure/azure-rest-api-specs`.

## Core Workflow

1. **Wish Clarification & Adaptive Routing (`gemini-4-carbon` high)**
   - Silently grounds in `docs/design.md`, `kb/`, and `assessment-baselines` before asking up to 3–4 multiple-choice questions with recommended defaults.
   - Routes routine tasks to **Fast Track** and open/complex tasks to **3-Step Experiment Track** (propose 2–3 options → parallel sparse-worktree experiments on `gpt-5.6-sol-fast` → pick winner & update `docs/design.md` first).
2. **Atomic Stacked Draft PRs (`gpt-5.6-sol-fast` build + `gemini-4-carbon` high fresh judge)**
   - `1 harness change`, `1 distilled Vally case`, or `1 skill-gap fix` = `1 Issue` = `1 Draft PR layer` inside a non-cone sparse worktree excluding `/specification/`.
   - Every oracle check proves it **can fail** against >= 3 negative variants before entering the stack.
3. **Stack-Tip Quality & Performance Gate**
   - Runs the Vally suite + compares the 4 canonical PR baselines (`#46679, #44988, #44288, #43918`) for accuracy and execution-time regressions.
   - Automatically splits uncovered skill defects into `kind:skill-gap` issues and bisects/ejects regressed layers.
4. **Factory Self-Evolution (`KB → Skill → Tool`)**
   - Every mined PR, rejected experiment, and repeated toil graduates from structured `kb/` cards into `.github/skills/` guidance and deterministic `tools/` CLIs.

## Quick Commands

```powershell
node tools/cli.ts status
node tools/cli.ts mine-baseline
node tools/cli.ts serve-board
npm test
```
