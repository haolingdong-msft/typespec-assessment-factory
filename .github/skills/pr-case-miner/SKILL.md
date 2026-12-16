---
name: pr-case-miner
description: Distills real Azure/azure-rest-api-specs pull requests and baseline archives into structured KB truth cards (kb/prs/*.json) and minimal hermetic Vally benchmark case specifications.
---

# PR Case Miner (`gemini-4-carbon`, `reasoning_effort: "high"`)

## Rules

1. **Never copy historical baseline output blindly into `oracle.json` (`REJ-002`)**. Cross-check observed `assessment.json` against product intent and `INVARIANTS.md`. If historical output reflects a skill defect (such as spurious `partial` coverage), record the intended truth in `oracle.json` and file a separate `kind:skill-gap` issue.
2. **Distill minimal self-contained TypeSpec (`base/` and `head/`)**:
   - Preserve the exact `artifactComparison.mode` (`existing-api-version` vs `new-api-version`) of the source PR.
   - Keep fixtures compact (30–80 lines) under `.github/skills/azure-typespec-assessment/evals/fixtures/<case-id>/` so each Vally case finishes quickly; never add synthetic services under root `specification/`.
3. **Record durable KB provenance**: Every `kb/prs/<pr>.json` and `kb/patterns/<id>.json` entry must cite exact PR numbers, commits, and trap notes.
