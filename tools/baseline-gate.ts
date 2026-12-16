import path from "node:path";
import { FACTORY_ROOT, loadFactoryConfig, readJson } from "./workflow-state.ts";

export type PrPerfMeasurement = {
  pr: number;
  safetyStatus: string;
  safetyCoverage: string;
  findings: { rest: number; sdk: number; guidelines: number; documentation: number };
  deterministicSeconds: number;
  dependencySeconds: number;
  observedWallSeconds: number;
  assessmentModel: string;
  reasoningEffort: string;
};

export type BaselineComparisonReport = {
  baselineDirectory: string;
  passed: boolean;
  perfRegressionThresholdRatio: number;
  regressions: {
    pr: number;
    kind: "verdict-regression" | "coverage-regression" | "finding-drift" | "perf-regression";
    detail: string;
  }[];
  improvements: {
    pr: number;
    detail: string;
  }[];
  rows: {
    pr: number;
    baselineModel: string;
    candidateModel: string;
    baselineCoverage: string;
    candidateCoverage: string;
    baselineDetSec: number;
    candidateDetSec: number;
    detDeltaPct: number;
    baselineWallSec: number;
    candidateWallSec: number;
  }[];
};

/**
 * Compares candidate 4-PR measurements at the Stack Tip against the canonical baseline
 * (`2026-12-11-main-4e4739d0b396`), checking both quality parity/improvements and
 * warm/comparable deterministic execution-time regressions.
 */
export function compareAgainstCanonicalBaseline(
  candidates: PrPerfMeasurement[],
  options: {
    factoryRoot?: string;
    maxDeterministicSlowdownRatio?: number;
    allowCoverageUpgradeToCompleteOnPrs?: number[];
  } = {},
): BaselineComparisonReport {
  const factoryRoot = options.factoryRoot ?? FACTORY_ROOT;
  const maxRatio = options.maxDeterministicSlowdownRatio ?? 1.25;
  const allowUpgrade = new Set(options.allowCoverageUpgradeToCompleteOnPrs ?? [46679]);

  const cfg = loadFactoryConfig(factoryRoot);
  const indexPath = cfg.baselineArchive.indexPath;
  const baselineRoot = path.dirname(indexPath);
  const latest = readJson<{ directory: string; summary: string; resolvedRunInputs: string }>(indexPath);
  const summary = readJson<{
    reports: {
      pr: number;
      verdict: string;
      coverage: string;
      deterministicSeconds: number;
      dependencySeconds: number;
      observedWallSeconds: number;
      findings: { rest: number; sdk: number; guidelines: number; documentation: number };
    }[];
  }>(path.join(baselineRoot, latest.summary));
  const resolved = readJson<{
    runs: {
      pr: number;
      aiConfiguration: { resolvedModel: string; resolvedReasoningEffort: string };
    }[];
  }>(path.join(baselineRoot, latest.resolvedRunInputs));

  const baseByPr = new Map(summary.reports.map((r) => [r.pr, r]));
  const modelByPr = new Map(
    resolved.runs.map((r) => [
      r.pr,
      `${r.aiConfiguration.resolvedModel} (${r.aiConfiguration.resolvedReasoningEffort})`,
    ]),
  );

  const regressions: BaselineComparisonReport["regressions"] = [];
  const improvements: BaselineComparisonReport["improvements"] = [];
  const rows: BaselineComparisonReport["rows"] = [];

  for (const cand of candidates) {
    const base = baseByPr.get(cand.pr);
    if (!base) continue;

    if (cand.safetyStatus !== base.verdict) {
      regressions.push({
        pr: cand.pr,
        kind: "verdict-regression",
        detail: `PR #${cand.pr} safety verdict changed from '${base.verdict}' to '${cand.safetyStatus}'.`,
      });
    }

    if (cand.safetyCoverage !== base.coverage) {
      if (
        base.coverage === "partial" &&
        cand.safetyCoverage === "complete" &&
        allowUpgrade.has(cand.pr)
      ) {
        improvements.push({
          pr: cand.pr,
          detail: `PR #${cand.pr} coverage improved from 'partial' to 'complete' (resolved known gap).`,
        });
      } else {
        regressions.push({
          pr: cand.pr,
          kind: "coverage-regression",
          detail: `PR #${cand.pr} coverage changed unexpectedly from '${base.coverage}' to '${cand.safetyCoverage}'.`,
        });
      }
    }

    const baseNetCompilerSec = Math.max(1, base.deterministicSeconds - base.dependencySeconds);
    const candNetCompilerSec = Math.max(1, cand.deterministicSeconds - cand.dependencySeconds);
    const ratio = candNetCompilerSec / baseNetCompilerSec;
    if (ratio > maxRatio && candNetCompilerSec - baseNetCompilerSec > 15) {
      regressions.push({
        pr: cand.pr,
        kind: "perf-regression",
        detail: `PR #${cand.pr} deterministic (excluding dep setup) slowed down from ${baseNetCompilerSec.toFixed(1)}s to ${candNetCompilerSec.toFixed(1)}s (${((ratio - 1) * 100).toFixed(1)}% > ${((maxRatio - 1) * 100).toFixed(0)}% threshold).`,
      });
    }

    rows.push({
      pr: cand.pr,
      baselineModel: modelByPr.get(cand.pr) ?? "unknown",
      candidateModel: `${cand.assessmentModel} (${cand.reasoningEffort})`,
      baselineCoverage: base.coverage,
      candidateCoverage: cand.safetyCoverage,
      baselineDetSec: base.deterministicSeconds,
      candidateDetSec: cand.deterministicSeconds,
      detDeltaPct: Number((((cand.deterministicSeconds - base.deterministicSeconds) / base.deterministicSeconds) * 100).toFixed(1)),
      baselineWallSec: base.observedWallSeconds,
      candidateWallSec: cand.observedWallSeconds,
    });
  }

  return {
    baselineDirectory: latest.directory,
    passed: regressions.length === 0,
    perfRegressionThresholdRatio: maxRatio,
    regressions,
    improvements,
    rows,
  };
}
