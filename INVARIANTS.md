# Strong Invariants (`INVARIANTS.md`)

Every worker session, gate, and factory self-improvement must preserve these invariants without exception:

1. **Never mutate the user's in-place `Azure/azure-rest-api-specs` checkout** (`C:\workspace\azure-rest-api-specs`). All branch, experiment, build, and verification work runs inside isolated sparse worktrees under `state/worktrees/` or OS temp directories.
2. **Every `Azure/azure-rest-api-specs` worktree must be a non-cone sparse worktree** created with `git worktree add --no-checkout` and configured to exclude `/specification/` (`/*` + `!/specification/`) before checkout. Only explicitly requested `specification/<service>` subpaths may be added when inspecting a specific historical PR.
3. **Preserve workspace root metadata above `.github/skills/azure-typespec-assessment`**. `skill-dependencies.ts` requires `package.json`, `pnpm-workspace.yaml`, and `pnpm-lock.yaml` above the skill directory. Evaluated benchmark fixtures materialize in temporary mini-git repositories (`--repo <temp-git-repo>`) and are never added under `Azure/azure-rest-api-specs/specification/`.
4. **Clarify wish-like inputs before touching production code**:
   - Ground silently in `docs/design.md`, `kb/`, and `assessment-baselines` before asking questions.
   - Lock `Done Bar`, `Hard Guardrails`, and `Track` (`fast-track` vs. `2-3 option experiment`).
   - For open/complex tasks, compare 2-3 options first, run isolated worktree experiments on the same baseline, and update `docs/design.md` before landing implementation layers.
5. **Atomic single-responsibility Draft PR layers (Multi-Target: `assessment` & `author`)**:
   - Never mix `azure-typespec-assessment` and `azure-typespec-author` / `azure-typespec-sdk-naming` changes in the same PR layer or stack (`cross-target-forbidden`).
   - Never mix benchmark case files (`evals/**` for Assessment; `evaluate/**` for Author) with production skill/script/refinement files in the same PR layer (`mixed-forbidden`).
   - For `azure-typespec-author`, never commit local environment overrides (`azsdk-mcp-local` or `azsdk-mcp-mock-local`) in `evaluate/evals/*.eval.yaml`; committed files must always specify `agent_environment: azsdk-mcp`.
   - `1 eval harness change`, `1 benchmark case`, or `1 root-cause skill fix` = `1 atomic Issue` = `1 Draft PR layer`.
   - All PRs targeting `Azure/azure-rest-api-specs` remain **Draft** (`--draft`), omit any `copilot-assessment` block, and **must include `Fixes Azure/azure-sdk-tools#<number>`** so GitHub natively links each PR to its Sprint board issue.
6. **Every check must be able to fail (Negative-Variant / Negative-Baseline Proof)**:
   - Assessment cases: every `oracle.json` must pass against valid output, deterministically fail against >= 3 broken variants, AND pass a **real `vally eval` execution (`results.jsonl` verdict)** locally (via `tools/vally-runner.ts`) or on ADO Pipeline `8404` before marking a benchmark PR verified (`--mode deterministic` alone is never sufficient).
   - Authoring cases: every `forced` authoring eval with deterministic file/compile/AST graders must prove the unedited starting `fixture/` fails those checks before authoring edits run (`proveAuthorFixtureBaselineFailsForcedChecks`) AND pass a real `vally eval` run (locally or on ADO Pipelines `8426`/`8427`).
7. **Two-tier verification & historical baseline preservation**:
   - Individual layers run fast targeted checks (`vitest` / `vally lint` / single-case check) + a fresh-session independent judge review bound to the exact `headSha`.
   - Stack-tip runs the full Vally suite plus the 4-PR performance & quality baseline (`#46679, #44988, #44288, #43918`), recording `execution-parameters.json` (including coordinator & assessment model IDs + reasoning effort) in a new comparison snapshot without overwriting `2026-12-11-main-4e4739d0b396`.
8. **Split gaps; bisect and eject regressions**:
   - Pre-existing skill gaps uncovered by honest benchmark cases become standalone `kind:skill-gap` issues — never weaken `oracle.json` to match buggy historical output.
   - True stack-tip regressions bisect across `L1..LN` and eject the offending layer (`git rebase --onto`) into a standalone `kind:regression` issue if not cleanly resolved.
