import fs from "node:fs";
import path from "node:path";
import { atomicWriteJson, FACTORY_ROOT, loadFactoryConfig, readJson } from "./workflow-state.ts";

export type PrKbCard = {
  schemaVersion: 1;
  prNumber: number;
  url: string;
  baselineSnapshot: string;
  runtimeCommit: string;
  assessmentModel: {
    modelId: string;
    reasoningEffort: string;
    contextTier: string;
  };
  projects: {
    path: string;
    comparisonMode: string;
  }[];
  changedFilesCount: number;
  timings: {
    deterministicSeconds: number;
    dependencySeconds: number;
    observedWallSeconds: number;
  };
  observedBaseline: {
    safetyStatus: string;
    safetyCoverage: string;
    findings: { rest: number; sdk: number; guidelines: number; documentation: number };
    sampleRules: { rest: string[]; sdk: string[]; guidelines: string[]; documentation: string[] };
    inferenceBlockedHunks: { hunkId: string; reason: string; message: string }[];
  };
  confirmedGroundTruth: {
    safetyStatus: string;
    safetyCoverage: string;
    notes: string;
    knownSkillGaps: string[];
  };
  derivedPatternIds: string[];
};

export type PatternCard = {
  schemaVersion: 1;
  patternId: string;
  title: string;
  dimension: "rest" | "downstream" | "compliance" | "documentQuality" | "coverage";
  sourcePrs: number[];
  summary: string;
  distillationGuidance: string;
  coveredByVallyCases: string[];
};

export type TrapCard = {
  schemaVersion: 1;
  trapId: string;
  title: string;
  stage: "kb-mining" | "fixture-distillation" | "coverage-analysis" | "vally-execution";
  provenance: string;
  symptom: string;
  rootCause: string;
  preventionRule: string;
  graduatedToTool?: string;
};

export function mineCanonicalBaselineIntoKb(factoryRoot: string = FACTORY_ROOT): {
  prsMined: number[];
  patternsWritten: number;
  trapsWritten: number;
} {
  const cfg = loadFactoryConfig(factoryRoot);
  const indexPath = cfg.baselineArchive.indexPath;
  const baselineRoot = path.dirname(indexPath);
  const latest = readJson<{
    directory: string;
    summary: string;
    resolvedRunInputs: string;
    runtimeCommit: string;
  }>(indexPath);

  const summary = readJson<{
    reports: {
      pr: number;
      verdict: string;
      coverage: string;
      deterministicSeconds: number;
      dependencySeconds: number;
      observedWallSeconds: number;
      findings: { rest: number; sdk: number; guidelines: number; documentation: number };
      assessmentJson: string;
    }[];
  }>(path.join(baselineRoot, latest.summary));

  const resolvedInputs = readJson<{
    runs: {
      pr: number;
      aiConfiguration: {
        resolvedModel: string;
        resolvedReasoningEffort: string;
        resolvedContextTier: string;
      };
      projects: { path: string; artifactComparison?: { mode?: string } }[];
    }[];
  }>(path.join(baselineRoot, latest.resolvedRunInputs));

  const runByPr = new Map(resolvedInputs.runs.map((r) => [r.pr, r]));
  const prsMined: number[] = [];

  for (const report of summary.reports) {
    const pr = report.pr;
    const run = runByPr.get(pr);
    const prDir = path.join(baselineRoot, latest.directory, `pr-${pr}`);
    const aj = readJson<Record<string, any>>(path.join(prDir, "assessment.json"));
    const pm = readJson<Record<string, any>>(path.join(prDir, "preparation-manifest.json"));
    const mi = readJson<Record<string, any>>(path.join(prDir, "model-input.json"));

    const irReasonByHunk = new Map<string, string>(
      (mi.inferenceRequests ?? []).map((ir: any) => [String(ir.hunkId), String(ir.reason)]),
    );

    const inferenceBlockedHunks = (aj.blockers ?? [])
      .filter((b: any) => typeof b === "object" && b !== null && b.code === "inference-blocked")
      .map((b: any) => ({
        hunkId: String(b.hunkId),
        reason: irReasonByHunk.get(String(b.hunkId)) ?? "unknown",
        message: String(b.message ?? ""),
      }));

    const dims = aj.dimensions ?? {};
    const sampleRules = {
      rest: [...new Set<string>((dims.rest?.findings ?? []).map((f: any) => String(f.rule ?? f.id)))].slice(0, 5),
      sdk: [...new Set<string>((dims.downstream?.findings ?? []).map((f: any) => String(f.rule ?? f.category ?? f.id)))].slice(0, 5),
      guidelines: [...new Set<string>((dims.compliance?.findings ?? []).map((f: any) => String(f.title ?? f.id)))].slice(0, 5),
      documentation: [...new Set<string>((dims.documentQuality?.findings ?? []).map((f: any) => String(f.title ?? f.id)))].slice(0, 5),
    };

    const isPr46679 = pr === 46679;
    const derivedPatternIds =
      pr === 43918
        ? ["safe-new-api-version-addition"]
        : pr === 44288
          ? ["existing-version-rest-and-sdk-breaking"]
          : pr === 44988
            ? ["multi-dimension-breaking-guidelines-and-docs"]
            : ["new-preview-version-breaking-and-patch-guideline", "version-and-tspconfig-complete-coverage"];

    const card: PrKbCard = {
      schemaVersion: 1,
      prNumber: pr,
      url: `https://github.com/Azure/azure-rest-api-specs/pull/${pr}`,
      baselineSnapshot: latest.directory,
      runtimeCommit: latest.runtimeCommit,
      assessmentModel: {
        modelId: run?.aiConfiguration.resolvedModel ?? "unknown",
        reasoningEffort: run?.aiConfiguration.resolvedReasoningEffort ?? "unknown",
        contextTier: run?.aiConfiguration.resolvedContextTier ?? "unknown",
      },
      projects: (run?.projects ?? []).map((p) => ({
        path: p.path,
        comparisonMode: p.artifactComparison?.mode ?? "unknown",
      })),
      changedFilesCount: Array.isArray(pm.changedFiles) ? pm.changedFiles.length : 0,
      timings: {
        deterministicSeconds: report.deterministicSeconds,
        dependencySeconds: report.dependencySeconds,
        observedWallSeconds: report.observedWallSeconds,
      },
      observedBaseline: {
        safetyStatus: String(aj.safety?.status ?? report.verdict),
        safetyCoverage: String(aj.safety?.coverage ?? report.coverage),
        findings: report.findings,
        sampleRules,
        inferenceBlockedHunks,
      },
      confirmedGroundTruth: {
        safetyStatus: String(aj.safety?.status ?? report.verdict),
        safetyCoverage: isPr46679 ? "complete" : String(aj.safety?.coverage ?? report.coverage),
        notes: isPr46679
          ? "Human-verified override (DEC-005): observed baseline reported partial coverage due to @Azure.Core.previewVersion missing from representedDecorators and tspconfig.yaml JS emitter option falling into unknown inference. Expected coverage after gap fix is 'complete'."
          : "Matches verified main baseline snapshot 2026-12-11-main-4e4739d0b396.",
        knownSkillGaps: isPr46679
          ? ["GAP-46679-PREVIEW-DECORATOR", "GAP-46679-TSPCONFIG-EMITTER-OPTION"]
          : [],
      },
      derivedPatternIds,
    };

    atomicWriteJson(path.join(factoryRoot, "kb", "prs", `${pr}.json`), card);
    prsMined.push(pr);
  }

  const patterns: PatternCard[] = [
    {
      schemaVersion: 1,
      patternId: "safe-new-api-version-addition",
      title: "Additive new preview/stable API version with zero breaking impact",
      dimension: "rest",
      sourcePrs: [43918],
      summary: "Adding a new API version with additive optional properties/operations passes REST, SDK, Guidelines, and Documentation checks with complete coverage.",
      distillationGuidance: "Include two API versions in Versions enum and add an optional documented property gated with @added(Versions.vNew) so comparison mode is 'new-api-version'.",
      coveredByVallyCases: [],
    },
    {
      schemaVersion: 1,
      patternId: "existing-version-rest-and-sdk-breaking",
      title: "Route/contract breaking change within an existing API version",
      dimension: "downstream",
      sourcePrs: [44288],
      summary: "Changing an operation route or removing/narrowing an existing model property in the same API version triggers both REST and downstream SDK breaking findings.",
      distillationGuidance: "Keep Versions enum unchanged ('existing-api-version' mode) and modify a resource route or remove/type-change an existing property.",
      coveredByVallyCases: [],
    },
    {
      schemaVersion: 1,
      patternId: "multi-dimension-breaking-guidelines-and-docs",
      title: "Combined compatibility breakings, missing suppression justification, and undocumented new declarations",
      dimension: "documentQuality",
      sourcePrs: [44988],
      summary: "Exercises all active dimensions simultaneously: REST/SDK breaking change, undocumented newly added interface/model (deterministic compiler doc check), and suppression/guideline compliance.",
      distillationGuidance: "Add an undocumented new model/interface alongside a breaking property/operation edit and a suppression lacking proper justification.",
      coveredByVallyCases: [],
    },
    {
      schemaVersion: 1,
      patternId: "version-and-tspconfig-complete-coverage",
      title: "New preview version with @Azure.Core.previewVersion/@useDependency and tspconfig language emitter flags",
      dimension: "coverage",
      sourcePrs: [46679],
      summary: "Adding a preview version decorated with @Azure.Core.previewVersion + @useDependency and toggling a language-specific emitter flag in tspconfig.yaml alongside PATCH/property breaking changes must achieve complete coverage without spurious inference-blocked blockers.",
      distillationGuidance: "Combine @Azure.Core.previewVersion on a new Versions member, a tspconfig.yaml emitter option edit, and a resource PATCH/property compatibility break.",
      coveredByVallyCases: [],
    },
  ];

  for (const pat of patterns) {
    atomicWriteJson(path.join(factoryRoot, "kb", "patterns", `${pat.patternId}.json`), pat);
  }

  const traps: TrapCard[] = [
    {
      schemaVersion: 1,
      trapId: "trap-blind-baseline-copy",
      title: "Never copy historical assessment.json output blindly into oracle.json",
      stage: "kb-mining",
      provenance: "PR #46679 review (2026-12-16)",
      symptom: "PR #46679 baseline had safety.coverage='partial', which was actually caused by two deterministic hunk-classification gaps rather than intended partial coverage.",
      rootCause: "@Azure.Core.previewVersion was missing from representedDecorators in run-assessment-analysis.ts:836-921, and tspconfig.yaml emitter options fell through to unknown inference.",
      preventionRule: "Always compare observed baseline coverage/findings against human product intent; when historical output reflects a skill bug, set oracle.json to the intended truth and file a standalone kind:skill-gap issue.",
      graduatedToTool: "tools/kb-miner.ts",
    },
    {
      schemaVersion: 1,
      trapId: "trap-source-association-phase-direction",
      title: "Stage 2b source-association maps confirmed findings to displaySources; it cannot heal Stage 2a inference-blocked hunks",
      stage: "coverage-analysis",
      provenance: "Commit 8edb16686c5 (#48279) & PR #46679 investigation",
      symptom: "Expecting AI source-association to associate unmapped diff hunks and clear partial coverage.",
      rootCause: "materialize-assessment-results.ts freezes inference.json at the end of Step 2a before generating source-association-input.json for confirmed findings only.",
      preventionRule: "Fix unmapped/supporting hunk coverage in Step 1 deterministicCoverage (run-assessment-analysis.ts), not in Step 2b source-association.",
    },
    {
      schemaVersion: 1,
      trapId: "trap-pnpm-workspace-bootstrap",
      title: "Assessment skill requires root pnpm workspace manifests above SKILL_ROOT",
      stage: "vally-execution",
      provenance: ".github/skills/azure-typespec-assessment/scripts/skill-dependencies.ts:13-44",
      symptom: "Mounting only the skill directory in an isolated temp folder fails with 'Assessment skill pnpm workspace is unavailable above ...'.",
      rootCause: "resolveWorkspace walks parent directories for package.json (exact pnpm packageManager), pnpm-workspace.yaml, and pnpm-lock.yaml.",
      preventionRule: "Invoke the skill from a sparse worktree of azure-rest-api-specs while passing --repo <temp-fixture-git-repo> for the assessed fixture.",
      graduatedToTool: "tools/sparse-worktree.ts",
    },
  ];

  for (const trap of traps) {
    atomicWriteJson(path.join(factoryRoot, "kb", "traps", `${trap.trapId}.json`), trap);
  }

  atomicWriteJson(path.join(factoryRoot, "kb", "index.json"), {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    baselineSnapshot: latest.directory,
    prs: prsMined,
    patterns: patterns.map((p) => ({
      patternId: p.patternId,
      dimension: p.dimension,
      sourcePrs: p.sourcePrs,
      coveredCount: p.coveredByVallyCases.length,
    })),
    traps: traps.map((t) => ({
      trapId: t.trapId,
      stage: t.stage,
      graduatedToTool: t.graduatedToTool ?? null,
    })),
  });

  return {
    prsMined,
    patternsWritten: patterns.length,
    trapsWritten: traps.length,
  };
}
