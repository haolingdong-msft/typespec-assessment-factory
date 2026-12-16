import fs from "node:fs";
import path from "node:path";
import { createIssue, listIssues, type FactoryIssue } from "./board-store.ts";
import type { TrapCard } from "./kb-miner.ts";
import { FACTORY_ROOT, readJson } from "./workflow-state.ts";

export type EvolutionSummary = {
  kbPrCards: number;
  kbPatterns: number;
  kbTraps: number;
  graduatedTools: string[];
  newlyFiledEvolutionIssues: FactoryIssue[];
};

export function runMetaEvolutionSweep(factoryRoot: string = FACTORY_ROOT): EvolutionSummary {
  const prsDir = path.join(factoryRoot, "kb", "prs");
  const patternsDir = path.join(factoryRoot, "kb", "patterns");
  const trapsDir = path.join(factoryRoot, "kb", "traps");

  const prFiles = fs.existsSync(prsDir) ? fs.readdirSync(prsDir).filter((f) => f.endsWith(".json")) : [];
  const patternFiles = fs.existsSync(patternsDir)
    ? fs.readdirSync(patternsDir).filter((f) => f.endsWith(".json"))
    : [];
  const trapFiles = fs.existsSync(trapsDir)
    ? fs.readdirSync(trapsDir).filter((f) => f.endsWith(".json"))
    : [];

  const traps = trapFiles.map((f) => readJson<TrapCard>(path.join(trapsDir, f)));
  const graduatedTools = traps
    .map((t) => t.graduatedToTool)
    .filter((t): t is string => Boolean(t));

  const existingIssues = listIssues(factoryRoot);
  const newlyFiledEvolutionIssues: FactoryIssue[] = [];

  for (const trap of traps) {
    if (trap.graduatedToTool) continue;
    const marker = `[evolve-tool] ${trap.trapId}`;
    const alreadyFiled = existingIssues.some((iss) => iss.title.includes(trap.trapId));
    if (!alreadyFiled) {
      const created = createIssue(
        {
          title: `${marker}: Graduate '${trap.title}' check into deterministic preflight`,
          kind: "evolve-tool",
          status: "filed",
          track: "fast-track",
          dependsOn: [],
          sourcePrs: [],
          linkedKbIds: [trap.trapId],
          acceptanceCriteria: [
            `Add deterministic guard for ${trap.trapId} under tools/`,
            `Add unit test proving the guard fails on negative input`,
            `Set graduatedToTool on kb/traps/${trap.trapId}.json and prune verbose prose from worker skill`,
          ],
          allowedPaths: ["tools/", "tests/", "kb/traps/", ".github/skills/"],
          offLimitsPaths: ["C:\\workspace\\azure-rest-api-specs\\specification\\"],
        },
        factoryRoot,
      );
      newlyFiledEvolutionIssues.push(created);
    }
  }

  return {
    kbPrCards: prFiles.length,
    kbPatterns: patternFiles.length,
    kbTraps: traps.length,
    graduatedTools,
    newlyFiledEvolutionIssues,
  };
}
