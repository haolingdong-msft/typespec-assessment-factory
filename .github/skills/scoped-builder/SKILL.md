---
name: scoped-builder
description: Executes exactly one atomic factory issue inside an isolated non-cone sparse worktree using gpt-5.6-sol-fast, enforcing single-responsibility diffs and negative-variant checks.
---

# Scoped Builder (`gpt-5.6-sol-fast`)

## Rules

1. **Operate exclusively inside a sparse worktree** created by `tools/sparse-worktree.ts` (`/*` + `!/specification/`). Never touch the user's primary in-place checkout.
2. **Respect strict scope purity (`tools/stack-controller.ts`)**:
   - Never mix `azure-typespec-assessment` and `azure-typespec-author` / `azure-typespec-sdk-naming` in the same PR layer (`cross-target-forbidden`).
   - For `target: "assessment"`: `eval-only` layers touch only `.github/skills/azure-typespec-assessment/evals/**`; `skill-production-only` layers touch only `.github/skills/azure-typespec-assessment/{SKILL.md,references,scripts,tests,docs}/**`.
   - For `target: "author"`: `eval-only` layers touch only `.github/skills/azure-typespec-author/evaluate/**` (and must keep `agent_environment: azsdk-mcp`, verified by `tools/author-eval-validator.ts`); `skill-production-only` layers touch only `.github/skills/azure-typespec-author/{SKILL.md,references,agentic-doc-refinement}/**` or `.github/skills/azure-typespec-sdk-naming/{SKILL.md,references}/**` (keep naming rules in `azure-typespec-sdk-naming`, never duplicated).
   - Never mix benchmark case additions with production skill fixes in the same commit or PR layer.
3. **Prove every check can fail**:
   - For benchmark cases: run `proveOracleCanFail` (>= 3 broken variants must fail), verify `oracle.dimensions.documentQuality.status` against actual deterministic doc-completeness output (`not-applicable` when 0 new model/interface/op/enum declarations exist), and verify the target mini-git fixture remains clean after assessment.
   - In Vally `.eval.yaml` files: use `type: capability`, **omit `environment.skills`** (so `--skill-dir` preserves workspace root & `.github/shared` imports), stage `workspace-seed` via `environment.files` with zero non-builtin imports in `evals/harness/`, pass an explicit named `--base baseline` ref, and instruct headless runs to stop after `finalize-assessment.ts` without starting `serve-assessment.ts`.
   - For authoring benchmark cases (`target: "author"`): run `validateAuthorEvalSpec` (confirming `agent_environment: azsdk-mcp`, `check-node-dependencies.ts`, and `tsp compile` graders) and `proveAuthorFixtureBaselineFailsForcedChecks` (confirming the unedited starting fixture fails post-edit assertions).
   - **Mandatory Real E2E Vally Gate (never stop at `--mode deterministic`)**: Before marking any `eval-case` or `eval-harness` layer verified, run `node tools/cli.ts check-eval-yaml` AND execute a **real end-to-end `vally eval` trial** via `node tools/cli.ts run-vally` locally (or queue remote ADO pipelines `8404` for assessment / `8426` & `8427` for author via `node tools/cli.ts ado-eval-cmd`) and confirm `results.jsonl` reports `passed: true`.
   - For skill fixes: verify the targeted unit/regression test fails before the fix and passes after the fix without weakening existing assertions.
