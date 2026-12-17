import fs from "node:fs";
import path from "node:path";
import type { TrapCard } from "./kb-miner.ts";
import { atomicWriteJson, FACTORY_ROOT } from "./workflow-state.ts";

export type AuthorEvalCaseSummary = {
  caseId: string;
  evalFile: string;
  area: string;
  suites: string[];
  modes: string[];
  agentEnvironment: string;
  fixturesReferenced: string[];
};

export type AuthorKbInventory = {
  schemaVersion: 1;
  updatedAt: string;
  skillPath: string;
  companionSkillPaths: string[];
  totalEvalFiles: number;
  suites: Record<string, { caseCount: number; caseIds: string[] }>;
  references: string[];
  cases: AuthorEvalCaseSummary[];
};

export function mineAuthorSkillIntoKb(options: {
  specsCheckoutPath: string;
  factoryRoot?: string;
}): {
  totalEvalFiles: number;
  suitesCount: number;
  trapsWritten: number;
} {
  const factoryRoot = options.factoryRoot ?? FACTORY_ROOT;
  const authorRoot = path.join(
    options.specsCheckoutPath,
    ".github",
    "skills",
    "azure-typespec-author",
  );
  const evalsDir = path.join(authorRoot, "evaluate", "evals");
  const refsDir = path.join(authorRoot, "references");

  if (!fs.existsSync(evalsDir)) {
    throw new Error(`azure-typespec-author evaluate/evals directory not found at ${evalsDir}`);
  }

  const evalFiles = fs
    .readdirSync(evalsDir)
    .filter((f) => f.endsWith(".eval.yaml"))
    .sort();

  const cases: AuthorEvalCaseSummary[] = [];
  const suites: Record<string, { caseCount: number; caseIds: string[] }> = {};

  for (const file of evalFiles) {
    const raw = fs.readFileSync(path.join(evalsDir, file), "utf8");
    const caseId = file.replace(/\.eval\.yaml$/, "");
    const areaMatch = raw.match(/^\s*area:\s*"?([A-Za-z0-9_-]+)"?/m);
    const envMatch = raw.match(/^agent_environment:\s*([A-Za-z0-9_-]+)/m);
    const suiteMatches = [...raw.matchAll(/^\s*suite:\s*"?([A-Za-z0-9_-]+)"?/gm)].map((m) => m[1]);
    const modeMatches = [...raw.matchAll(/^\s*mode:\s*"?([A-Za-z0-9_-]+)"?/gm)].map((m) => m[1]);
    const fixtureMatches = [
      ...raw.matchAll(/src:\s*\.\.\/fixtures\/([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)?)/g),
    ].map((m) => m[1].split("/")[0]);

    const uniqueSuites = [...new Set(suiteMatches)];
    for (const s of uniqueSuites) {
      suites[s] ??= { caseCount: 0, caseIds: [] };
      suites[s].caseCount += 1;
      suites[s].caseIds.push(caseId);
    }

    cases.push({
      caseId,
      evalFile: file,
      area: areaMatch?.[1] ?? "unknown",
      suites: uniqueSuites,
      modes: [...new Set(modeMatches)],
      agentEnvironment: envMatch?.[1] ?? "unknown",
      fixturesReferenced: [...new Set(fixtureMatches)],
    });
  }

  const references = fs.existsSync(refsDir)
    ? fs
        .readdirSync(refsDir)
        .filter((f) => f.endsWith(".md"))
        .sort()
    : [];

  const authorKbDir = path.join(factoryRoot, "kb", "author");
  fs.mkdirSync(authorKbDir, { recursive: true });

  const inventory: AuthorKbInventory = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    skillPath: ".github/skills/azure-typespec-author",
    companionSkillPaths: [".github/skills/azure-typespec-sdk-naming"],
    totalEvalFiles: cases.length,
    suites,
    references,
    cases,
  };
  atomicWriteJson(path.join(authorKbDir, "suites.json"), inventory);

  const authorTraps: TrapCard[] = [
    {
      schemaVersion: 1,
      trapId: "trap-author-never-commit-local-mcp-env",
      title: "Never commit azsdk-mcp-local or azsdk-mcp-mock-local in evaluate/evals/*.eval.yaml",
      stage: "vally-execution",
      provenance: ".github/skills/azure-typespec-author/evaluate/README.md:62-75",
      symptom: "CI benchmark pipeline fails or runs wrong MCP mode when local setup-environment.ts overrides are accidentally committed.",
      rootCause: "setup-environment.ts rewrites root agent_environment to azsdk-mcp-local / azsdk-mcp-mock-local for local runs.",
      preventionRule: "Enforce root agent_environment === 'azsdk-mcp' across all committed evaluate/evals/*.eval.yaml files.",
      graduatedToTool: "tools/author-eval-validator.ts",
    },
    {
      schemaVersion: 1,
      trapId: "trap-author-preserve-node-modules-junction",
      title: "Forced authoring evals must verify node_modules and packages setup are preserved",
      stage: "vally-execution",
      provenance: ".github/skills/azure-typespec-author/SKILL.md:83-86 & evaluate/evals/001005.eval.yaml",
      symptom: "An agent deletes node_modules or fixture links during Step 6 validation cleanup.",
      rootCause: "Over-broad cleanup after tsp compile removes symlinked FIXTURE_NODE_MODULES.",
      preventionRule: "Stage check-node-dependencies.ts and include run-command graders checking node_modules and packages on forced source-authoring stimuli.",
      graduatedToTool: "tools/author-eval-validator.ts",
    },
    {
      schemaVersion: 1,
      trapId: "trap-author-separate-naming-skill-ownership",
      title: "Keep client.tsp SDK naming rules in azure-typespec-sdk-naming, never duplicated in azure-typespec-author",
      stage: "kb-mining",
      provenance: ".github/skills/azure-typespec-author/SKILL.md:50-51,64-66",
      symptom: "Naming guidance drifts between authoring Step 4 and direct client.tsp overrides.",
      rootCause: "azure-typespec-author delegates naming planning/apply to co-mounted azure-typespec-sdk-naming.",
      preventionRule: "Route naming-rule updates to azure-typespec-sdk-naming + 007xxx/008xxx naming evals, and source-authoring workflow updates to azure-typespec-author.",
      graduatedToTool: "tools/stack-controller.ts",
    },
  ];

  for (const trap of authorTraps) {
    atomicWriteJson(path.join(factoryRoot, "kb", "traps", `${trap.trapId}.json`), trap);
  }

  return {
    totalEvalFiles: cases.length,
    suitesCount: Object.keys(suites).length,
    trapsWritten: authorTraps.length,
  };
}
