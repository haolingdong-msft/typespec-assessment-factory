import { spawnSync } from "node:child_process";

export type DimensionExpectation = {
  status: "passed" | "failed" | "not-assessed" | "not-applicable";
  coverage?: "complete" | "partial" | "blocked";
  minFindings?: number;
  maxFindings?: number;
};

export type FindingExpectation = {
  dimension: "rest" | "downstream" | "compliance" | "documentQuality";
  ruleIncludes?: string;
  titleIncludes?: string;
  operationIncludes?: string;
  declarationIncludes?: string;
  textIncludes?: string;
};

export type AssessmentOracle = {
  schemaVersion: 1;
  caseId: string;
  sourcePr?: number;
  description: string;
  expectedSafety: {
    status: "passed" | "failed" | "not-assessed";
    verdict?: "passed" | "failed" | "unknown";
    coverage: "complete" | "partial" | "blocked";
  };
  dimensions: {
    rest?: DimensionExpectation;
    downstream?: DimensionExpectation;
    compliance?: DimensionExpectation;
    documentQuality?: DimensionExpectation;
  };
  forbidInferenceBlocked?: boolean;
  mustFind: FindingExpectation[];
  mustNotFind: FindingExpectation[];
};

export type AssessmentDocument = {
  schemaVersion?: number;
  safety?: {
    status?: string;
    verdict?: string;
    coverage?: string;
  };
  dimensions?: Record<
    string,
    {
      status?: string;
      coverage?: unknown;
      findings?: Record<string, unknown>[];
      blockers?: Record<string, unknown>[];
    }
  >;
  blockers?: unknown[];
};

function findingMatches(finding: Record<string, unknown>, exp: FindingExpectation): boolean {
  const serialized = JSON.stringify(finding).toLowerCase();
  if (exp.ruleIncludes) {
    const rule = String(finding.rule ?? finding.ruleId ?? finding.code ?? "").toLowerCase();
    if (!rule.includes(exp.ruleIncludes.toLowerCase())) return false;
  }
  if (exp.titleIncludes) {
    const title = String(finding.title ?? finding.actual ?? finding.summary ?? "").toLowerCase();
    if (!title.includes(exp.titleIncludes.toLowerCase())) return false;
  }
  if (exp.operationIncludes) {
    const ops = JSON.stringify(finding.operationIds ?? finding.operations ?? "").toLowerCase();
    if (!ops.includes(exp.operationIncludes.toLowerCase())) return false;
  }
  if (exp.declarationIncludes) {
    const decl = JSON.stringify(
      finding.declaration ?? finding.declarationIds ?? finding.displaySources ?? "",
    ).toLowerCase();
    if (!decl.includes(exp.declarationIncludes.toLowerCase())) return false;
  }
  if (exp.textIncludes && !serialized.includes(exp.textIncludes.toLowerCase())) {
    return false;
  }
  return true;
}

export function checkReadOnlyGitRepo(
  repoPath: string,
  expectedHeadSha?: string,
): string[] {
  const errors: string[] = [];
  const status = spawnSync("git", ["--no-pager", "status", "--porcelain"], {
    cwd: repoPath,
    encoding: "utf8",
    windowsHide: true,
  });
  if (status.status !== 0) {
    errors.push(`Unable to check git status in ${repoPath}: ${status.stderr}`);
    return errors;
  }
  if (status.stdout.trim().length > 0) {
    errors.push(`Read-only invariant violated: assessed repo has dirty working tree:\n${status.stdout.trim()}`);
  }
  if (expectedHeadSha) {
    const head = spawnSync("git", ["--no-pager", "rev-parse", "HEAD"], {
      cwd: repoPath,
      encoding: "utf8",
      windowsHide: true,
    });
    if (head.status !== 0 || head.stdout.trim() !== expectedHeadSha) {
      errors.push(
        `Read-only invariant violated: HEAD changed from ${expectedHeadSha} to ${head.stdout.trim()}`,
      );
    }
  }
  return errors;
}

export function gradeAssessmentAgainstOracle(
  assessment: AssessmentDocument,
  oracle: AssessmentOracle,
  workflowState?: { state?: string },
): { passed: boolean; errors: string[] } {
  const errors: string[] = [];

  if (workflowState && workflowState.state !== "complete") {
    errors.push(`Expected workflow-state 'complete', got '${String(workflowState.state)}'.`);
  }
  if (assessment.schemaVersion !== 1) {
    errors.push(`Expected assessment.schemaVersion 1, got '${String(assessment.schemaVersion)}'.`);
  }

  if (assessment.safety?.status !== oracle.expectedSafety.status) {
    errors.push(
      `safety.status mismatch: expected '${oracle.expectedSafety.status}', got '${String(assessment.safety?.status)}'.`,
    );
  }
  if (
    oracle.expectedSafety.verdict &&
    assessment.safety?.verdict !== oracle.expectedSafety.verdict
  ) {
    errors.push(
      `safety.verdict mismatch: expected '${oracle.expectedSafety.verdict}', got '${String(assessment.safety?.verdict)}'.`,
    );
  }
  if (assessment.safety?.coverage !== oracle.expectedSafety.coverage) {
    errors.push(
      `safety.coverage mismatch: expected '${oracle.expectedSafety.coverage}', got '${String(assessment.safety?.coverage)}'.`,
    );
  }

  if (oracle.forbidInferenceBlocked) {
    const hasInferenceBlocked = (assessment.blockers ?? []).some(
      (b) => typeof b === "object" && b !== null && (b as Record<string, unknown>).code === "inference-blocked",
    );
    if (hasInferenceBlocked) {
      errors.push("Unexpected inference-blocked entry present while forbidInferenceBlocked=true.");
    }
  }

  for (const [dimName, exp] of Object.entries(oracle.dimensions)) {
    if (!exp) continue;
    const actualDim = assessment.dimensions?.[dimName];
    if (!actualDim) {
      errors.push(`Missing dimension '${dimName}' in assessment.json.`);
      continue;
    }
    if (actualDim.status !== exp.status) {
      errors.push(
        `dimensions.${dimName}.status mismatch: expected '${exp.status}', got '${String(actualDim.status)}'.`,
      );
    }
    if (exp.coverage !== undefined && actualDim.coverage !== exp.coverage) {
      errors.push(
        `dimensions.${dimName}.coverage mismatch: expected '${exp.coverage}', got '${String(actualDim.coverage)}'.`,
      );
    }
    const count = (actualDim.findings ?? []).length;
    if (exp.minFindings !== undefined && count < exp.minFindings) {
      errors.push(`dimensions.${dimName} findings count ${count} < minFindings ${exp.minFindings}.`);
    }
    if (exp.maxFindings !== undefined && count > exp.maxFindings) {
      errors.push(`dimensions.${dimName} findings count ${count} > maxFindings ${exp.maxFindings}.`);
    }
  }

  for (const req of oracle.mustFind) {
    const findings = assessment.dimensions?.[req.dimension]?.findings ?? [];
    if (!findings.some((f) => findingMatches(f, req))) {
      errors.push(`Missing required finding in '${req.dimension}': ${JSON.stringify(req)}`);
    }
  }

  for (const forbidden of oracle.mustNotFind) {
    const findings = assessment.dimensions?.[forbidden.dimension]?.findings ?? [];
    if (findings.some((f) => findingMatches(f, forbidden))) {
      errors.push(`Matched forbidden false-positive finding in '${forbidden.dimension}': ${JSON.stringify(forbidden)}`);
    }
  }

  return { passed: errors.length === 0, errors };
}

/**
 * Slide 7 Invariant ("Every check must be able to fail"):
 * Synthesizes >= 3 broken variants from a valid assessment document and verifies
 * that the oracle grader rejects EVERY single broken variant.
 */
export function proveOracleCanFail(
  validAssessment: AssessmentDocument,
  oracle: AssessmentOracle,
): { proven: boolean; variantCount: number; failures: string[] } {
  const variants: { name: string; doc: AssessmentDocument; state?: { state?: string } }[] = [];

  const flippedSafety = structuredClone(validAssessment);
  if (flippedSafety.safety) {
    flippedSafety.safety.status = oracle.expectedSafety.status === "passed" ? "failed" : "passed";
  }
  variants.push({ name: "flipped-safety-status", doc: flippedSafety });

  const degradedCoverage = structuredClone(validAssessment);
  if (degradedCoverage.safety) {
    degradedCoverage.safety.coverage =
      oracle.expectedSafety.coverage === "complete" ? "partial" : "complete";
  }
  variants.push({ name: "mutated-safety-coverage", doc: degradedCoverage });

  variants.push({
    name: "incomplete-workflow-state",
    doc: structuredClone(validAssessment),
    state: { state: "awaiting-agent-judgment" },
  });

  if (oracle.mustFind.length > 0) {
    const missingMustFind = structuredClone(validAssessment);
    const targetDim = oracle.mustFind[0].dimension;
    if (missingMustFind.dimensions?.[targetDim]) {
      missingMustFind.dimensions[targetDim].findings = [];
    }
    variants.push({ name: "stripped-must-find-findings", doc: missingMustFind });
  }

  if (oracle.mustNotFind.length > 0) {
    const injectedFalsePositive = structuredClone(validAssessment);
    const f = oracle.mustNotFind[0];
    injectedFalsePositive.dimensions ??= {};
    injectedFalsePositive.dimensions[f.dimension] ??= { status: "failed", findings: [] };
    injectedFalsePositive.dimensions[f.dimension].findings ??= [];
    injectedFalsePositive.dimensions[f.dimension].findings!.push({
      rule: f.ruleIncludes ?? "injected-rule",
      title: f.titleIncludes ?? "injected-title",
      operationIds: f.operationIncludes ? [f.operationIncludes] : [],
      declaration: f.declarationIncludes ? { qualifiedName: f.declarationIncludes } : undefined,
      note: f.textIncludes ?? "",
    });
    variants.push({ name: "injected-must-not-find", doc: injectedFalsePositive });
  }

  const failures: string[] = [];
  for (const v of variants) {
    const res = gradeAssessmentAgainstOracle(v.doc, oracle, v.state ?? { state: "complete" });
    if (res.passed) {
      failures.push(`Vacuous oracle check: broken variant '${v.name}' unexpectedly PASSED!`);
    }
  }

  return {
    proven: failures.length === 0 && variants.length >= 3,
    variantCount: variants.length,
    failures,
  };
}
