# Architecture & Governance Decisions (`DECISIONS.md`)

## Part 1: Confirmed Architecture & User Decisions

| ID | Date | Decision | Rationale |
|---|---|---|---|
| `DEC-001` | 2026-12-16 | Host factory control plane, Issues, KB, Tools, and Worker Skills in a standalone repository (`typespec-assessment-factory`), local-first then GitHub. | Prevents noisy granular factory issues and internal KB evolution from polluting `Azure/azure-rest-api-specs` or hitting Protected Files gates. |
| `DEC-002` | 2026-12-16 | Deliver target changes as fine-grained **Stacked Draft PRs** (`main <- L1 <- L2 <- ... <- LN`) and run the expensive 4-PR Baseline Gate at the **Stack Tip (`LN`)**. | Preserves tiny, single-purpose diffs without blocking downstream layers on human merge or running 35-minute baselines on every intermediate commit. |
| `DEC-003` | 2026-12-16 | Model routing: **`gemini-4-carbon` (`reasoning_effort: "high"`)** for Design, Clarification, PR Mining, and Fresh-Session Judging; **`gpt-5.6-sol-fast`** for Parallel Experiments and Scoped Layer Implementation. | Pairs deep architectural reasoning on high-leverage design/review gates with fast, cost-efficient execution inside bounded sparse worktrees. |
| `DEC-004` | 2026-12-16 | Two-suite division of labor: **distilled Vally cases** test fine-grained semantic/breaking accuracy quickly; **canonical 4-PR baseline runs (`#46679, #44988, #44288, #43918`)** at stack tip guard real-world execution-time performance and end-to-end regressions. | Vally requires fast (<120s) hermetic cases, whereas real multi-hundred-second PRs are essential to catch compiler/analyzer performance regressions. |
| `DEC-005` | 2026-12-16 | Language-specific emitter flags in `tspconfig.yaml` (such as `@azure-tools/typespec-ts` `experimental-split-models-by-visibility`) that lie outside AutoRest and language-neutral TCGC scope must NOT degrade `safety.coverage` to `partial`. | Confirmed during `#46679` root-cause review: `safety` scope is REST + TCGC downstream compatibility; unmapped language-specific emitter flags should be treated as supporting generation configuration (`complete` coverage) rather than `inference-blocked`. |
| `DEC-006` | 2026-12-17 | Expand factory to dual-product support: `target: "assessment"` (`.github/skills/azure-typespec-assessment`) and `target: "author"` (`.github/skills/azure-typespec-author` + co-mounted `.github/skills/azure-typespec-sdk-naming` & `evaluate/`). | Reuses the exact same wish-clarification, 3-step experiment, sparse-worktree stacked Draft PR, fresh-judge, and `KB → Skill → Tool` self-evolution engine across both authoring and assessment while keeping each target's benchmarks and gates strictly isolated. |
| `DEC-007` | 2026-12-17 | Never create Epic issues; create atomic work issues directly in `Azure/azure-sdk-tools` with label `"TypeSpec and Customization"` and set `Sprint` dynamically to `@current` on Azure Project `#865` (View `#48`), while opening Draft PRs in `Azure/azure-rest-api-specs`. | Matches team E2E Sprint Board governance and View 48 filter (`label:"TypeSpec and Customization" sprint:@previous,@current,@next`). |

## Part 2: Two-Way Doors (Reversible Choices & Revisit Triggers)

| ID | Choice | Revisit Trigger |
|---|---|---|
| `TWD-001` | Local JSON-backed `board/` store mirroring GitHub Issues/Stacks 1:1 until remote `factoryRepository` is configured. | Switch `board-store.ts` to bidirectional `gh issue` sync immediately once user pushes `typespec-assessment-factory` to GitHub. |
| `TWD-002` | Skip 4-PR full baseline rerun by default when a stack modifies exclusively `evals/**` with zero hash change in `SKILL.md`, `references/**`, or `scripts/**` (overridable via `--force-baseline`). | Revisit if eval harness shares runtime code paths with `scripts/`. |

## Part 3: Rejected Approaches & Anti-Patterns (Never Re-Introduce)

| ID | Rejected Approach | Why It Failed / Was Rejected |
|---|---|---|
| `REJ-001` | Single open-ended overnight prompt for complex optimization/architecture work. | Burned 12h / 160.5M tokens with 0/12 passing reports by locking onto a flawed first guess and weakening checks. Replaced by the 3-Step Workflow. |
| `REJ-002` | Copying historical baseline `assessment.json` output blindly as Vally ground truth (`oracle.json`). | Would bake existing skill bugs (e.g. `#46679`'s accidental `coverage: "partial"`) into regression tests instead of filing `skill-gap` issues. |
| `REJ-003` | Committing synthetic benchmark fixtures under `Azure/azure-rest-api-specs/specification/`. | Pollutes public service directories, CODEOWNERS/label checks, and cross-repo tooling. Use `evals/fixtures/<id>/{base,head}` + temporary git repo materialization instead. |
