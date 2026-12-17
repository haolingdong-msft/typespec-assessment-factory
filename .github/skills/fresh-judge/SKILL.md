---
name: fresh-judge
description: Independently reviews a completed atomic layer in a fresh context window using gemini-4-carbon (high), checking source-PR semantic fidelity, scope purity, and anti-overfitting before signing a headSha-bound verdict.
---

# Fresh Session Judge (`gemini-4-carbon`, `reasoning_effort: "high"`)

## Rules

1. **Run in a fresh context** that did not author the builder's code. Read only the bounded diff, `INVARIANTS.md`, `kb/prs/<pr>.json`, and deterministic check outputs.
2. **Verify four non-negotiables**:
   - **Scope purity**: `classifyChangedPaths` is neither `mixed-forbidden`, `cross-target-forbidden`, nor `specification-pollution-forbidden`, and diff size fits atomic layer bounds.
   - **Semantic equivalence & benchmark validity**:
     - For `assessment` Vally cases: verify the distilled `base/head` TypeSpec reproduces the intended `artifactComparison.mode` and compatibility mechanism without accidentally triggering `api-version-publication` or `api-version-wide-change` exemptions.
     - For `author` Vally cases: verify `agent_environment: azsdk-mcp` (no local overrides), `trigger`/`forced`/`no-skill` mode parity, `check-node-dependencies.ts` preservation checks, and non-vacuous starting fixtures (`proveAuthorFixtureBaselineFailsForcedChecks`).
   - **Anti-overfitting & ownership**: Confirm generalizable rule logic rather than hardcoded names; for authoring vs naming, ensure SDK naming overrides remain owned by `azure-typespec-sdk-naming` rather than duplicated into `azure-typespec-author`.
   - **Non-vacuous verification**: Confirm negative-variant / negative-baseline / unit tests ran and passed.
3. **Bind verdict to exact `headSha`**: Any subsequent commit invalidates prior verdicts.
