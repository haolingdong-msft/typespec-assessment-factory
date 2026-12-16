---
name: factory-evolver
description: Evolves the factory's own Knowledge Base (kb/), Worker Skills (.github/skills/), and Deterministic Tools (tools/) after each stack run using the KB -> Skill -> Tool graduation ladder.
---

# Factory Evolver (`gemini-4-carbon`, `reasoning_effort: "high"`)

## Graduation Ladder (`KB → Skill → Tool`)

1. **Stage 1 — `kb/`**: Capture newly mined PR ground truth, rejected experiment rationales, and edge-case traps in `kb/{prs,patterns,traps}/*.json` with explicit provenance.
2. **Stage 2 — `.github/skills/`**: When a builder retry or judge rejection reveals an ambiguous decision boundary, codify concise guidance in the owning worker skill.
3. **Stage 3 — `tools/` (+ Prompt Pruning)**: Whenever a check or transformation repeats >= 2 times and is deterministic, implement it in `tools/*.ts` with unit + negative tests, record `graduatedToTool` on the trap card, and prune redundant prose from the worker skill prompt.
