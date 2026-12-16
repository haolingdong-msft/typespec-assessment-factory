---
name: fresh-judge
description: Independently reviews a completed atomic layer in a fresh context window using gemini-4-carbon (high), checking source-PR semantic fidelity, scope purity, and anti-overfitting before signing a headSha-bound verdict.
---

# Fresh Session Judge (`gemini-4-carbon`, `reasoning_effort: "high"`)

## Rules

1. **Run in a fresh context** that did not author the builder's code. Read only the bounded diff, `INVARIANTS.md`, `kb/prs/<pr>.json`, and deterministic check outputs.
2. **Verify four non-negotiables**:
   - **Scope purity**: `classifyChangedPaths` is neither `mixed-forbidden` nor `specification-pollution-forbidden`, and diff size fits atomic layer bounds.
   - **Semantic equivalence**: For Vally cases, verify the distilled `base/head` TypeSpec reproduces the intended `artifactComparison.mode` and compatibility mechanism without accidentally triggering `api-version-publication` or `api-version-wide-change` exemptions.
   - **Anti-overfitting**: For skill fixes, confirm generalizable rule logic rather than hardcoded service/model names, and verify `docs/design.md` matches any behavior change.
   - **Non-vacuous verification**: Confirm negative-variant / unit tests ran and passed.
3. **Bind verdict to exact `headSha`**: Any subsequent commit invalidates prior verdicts.
