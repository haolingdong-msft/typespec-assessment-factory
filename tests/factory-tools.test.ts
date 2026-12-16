import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { DraftStack } from "../tools/board-store.ts";
import { materializeFixtureGitRepo } from "../tools/fixture-harness.ts";
import {
  checkReadOnlyGitRepo,
  gradeAssessmentAgainstOracle,
  proveOracleCanFail,
  type AssessmentDocument,
  type AssessmentOracle,
} from "../tools/oracle-grader.ts";
import { buildNonConeSparsePatterns } from "../tools/sparse-worktree.ts";
import {
  bisectStackRegression,
  classifyChangedPaths,
  ejectLayerFromGitStack,
} from "../tools/stack-controller.ts";

test("buildNonConeSparsePatterns excludes /specification/ by default and validates extra subpaths", () => {
  assert.deepEqual(buildNonConeSparsePatterns(), ["/*", "!/specification/"]);
  assert.deepEqual(buildNonConeSparsePatterns(["specification/horizondb"]), [
    "/*",
    "!/specification/",
    "/specification/horizondb/",
  ]);
  assert.throws(() => buildNonConeSparsePatterns(["specification"]), /specific subdirectory/);
});

test("classifyChangedPaths enforces atomic PR separation and blocks specification/ pollution", () => {
  assert.equal(
    classifyChangedPaths(["specification/widget/main.tsp"]).classification,
    "specification-pollution-forbidden",
  );
  assert.equal(
    classifyChangedPaths([
      ".github/skills/azure-typespec-assessment/evals/cases/001.eval.yaml",
      ".github/skills/azure-typespec-assessment/scripts/run-assessment-analysis.ts",
    ]).classification,
    "mixed-forbidden",
  );
  assert.equal(
    classifyChangedPaths([
      ".github/skills/azure-typespec-assessment/evals/fixtures/001/oracle.json",
    ]).classification,
    "eval-only",
  );
  assert.equal(
    classifyChangedPaths([
      ".github/skills/azure-typespec-assessment/scripts/run-assessment-analysis.ts",
      ".github/skills/azure-typespec-assessment/tests/run-assessment-analysis.test.ts",
    ]).classification,
    "skill-production-only",
  );
});

test("oracle-grader validates expected findings and proves every oracle check can fail", () => {
  const oracle: AssessmentOracle = {
    schemaVersion: 1,
    caseId: "002-route-change",
    sourcePr: 44288,
    description: "Existing version route breaking change",
    expectedSafety: { status: "failed", verdict: "failed", coverage: "complete" },
    dimensions: {
      rest: { status: "failed", coverage: "complete", minFindings: 1 },
      downstream: { status: "failed", coverage: "complete", minFindings: 1 },
      compliance: { status: "passed" },
    },
    forbidInferenceBlocked: true,
    mustFind: [{ dimension: "rest", ruleIncludes: "path-changed" }],
    mustNotFind: [{ dimension: "compliance", titleIncludes: "non-recommended" }],
  };

  const validDoc: AssessmentDocument = {
    schemaVersion: 1,
    safety: { status: "failed", verdict: "failed", coverage: "complete" },
    dimensions: {
      rest: {
        status: "failed",
        coverage: "complete",
        findings: [{ id: "r1", rule: "path-changed", actual: "Route changed" }],
      },
      downstream: {
        status: "failed",
        coverage: "complete",
        findings: [{ id: "d1", rule: "method-removed" }],
      },
      compliance: { status: "passed", findings: [] },
    },
    blockers: [],
  };

  const grade = gradeAssessmentAgainstOracle(validDoc, oracle, { state: "complete" });
  assert.equal(grade.passed, true, grade.errors.join("\n"));

  const proof = proveOracleCanFail(validDoc, oracle);
  assert.equal(proof.proven, true, proof.failures.join("\n"));
  assert.ok(proof.variantCount >= 5);
});

test("materializeFixtureGitRepo builds clean base/head commits and checkReadOnlyGitRepo catches mutations", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "factory-fixture-test-"));
  try {
    const fixtureDir = path.join(tmp, "fixture");
    fs.mkdirSync(path.join(fixtureDir, "base"), { recursive: true });
    fs.mkdirSync(path.join(fixtureDir, "head"), { recursive: true });
    fs.writeFileSync(path.join(fixtureDir, "base", "main.tsp"), "namespace Widget;\nmodel A { x: string; }\n");
    fs.writeFileSync(path.join(fixtureDir, "head", "main.tsp"), "namespace Widget;\nmodel A { x: int32; }\n");

    const repoOut = path.join(tmp, "repo");
    const mat = materializeFixtureGitRepo({ fixtureDir, outputRepoDir: repoOut });
    assert.notEqual(mat.baseSha, mat.headSha);
    assert.deepEqual(checkReadOnlyGitRepo(mat.repoPath, mat.headSha), []);

    fs.writeFileSync(path.join(mat.repoPath, "rogue.txt"), "mutated");
    const dirtyErrors = checkReadOnlyGitRepo(mat.repoPath, mat.headSha);
    assert.equal(dirtyErrors.length, 1);
    assert.match(dirtyErrors[0], /Read-only invariant violated/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("bisectStackRegression pinpoints offending layer and ejectLayerFromGitStack rebases healthy layers", async () => {
  const idx = await bisectStackRegression(["L1", "L2", "L3", "L4"], (layer) => layer === "L1");
  assert.equal(idx, 1);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "factory-stack-eject-"));
  try {
    const git = (args: string[]) =>
      spawnSync("git", ["--no-pager", ...args], { cwd: tmp, encoding: "utf8", windowsHide: true });

    git(["init", "-b", "main"]);
    git(["config", "user.email", "test@example.com"]);
    git(["config", "user.name", "Test"]);
    fs.writeFileSync(path.join(tmp, "base.txt"), "base\n");
    git(["add", "-A"]);
    git(["commit", "-m", "base"]);
    const baseCommit = git(["rev-parse", "HEAD"]).stdout.trim();

    git(["checkout", "-b", "factory/s1/01-l1"]);
    fs.writeFileSync(path.join(tmp, "l1.txt"), "l1\n");
    git(["add", "-A"]);
    git(["commit", "-m", "l1"]);

    git(["checkout", "-b", "factory/s1/02-bad"]);
    fs.writeFileSync(path.join(tmp, "bad.txt"), "bad\n");
    git(["add", "-A"]);
    git(["commit", "-m", "bad"]);

    git(["checkout", "-b", "factory/s1/03-l3"]);
    fs.writeFileSync(path.join(tmp, "l3.txt"), "l3\n");
    git(["add", "-A"]);
    git(["commit", "-m", "l3"]);

    const stack: DraftStack = {
      stackId: "s1",
      epicId: "ISS-001",
      title: "Test stack",
      baseRef: "main",
      baseCommit,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      layers: [
        {
          layerIndex: 1,
          issueId: "ISS-002",
          title: "L1",
          branchName: "factory/s1/01-l1",
          baseBranch: "main",
          localCheckPassed: true,
          negativeVariantCheckPassed: true,
          freshJudgeApproved: true,
          status: "in-stack",
        },
        {
          layerIndex: 2,
          issueId: "ISS-003",
          title: "L2 bad",
          branchName: "factory/s1/02-bad",
          baseBranch: "factory/s1/01-l1",
          localCheckPassed: true,
          negativeVariantCheckPassed: true,
          freshJudgeApproved: true,
          status: "in-stack",
        },
        {
          layerIndex: 3,
          issueId: "ISS-004",
          title: "L3 good",
          branchName: "factory/s1/03-l3",
          baseBranch: "factory/s1/02-bad",
          localCheckPassed: true,
          negativeVariantCheckPassed: true,
          freshJudgeApproved: true,
          status: "in-stack",
        },
      ],
    };

    ejectLayerFromGitStack(tmp, stack, 2);
    assert.equal(stack.layers[1].status, "ejected");
    assert.equal(stack.layers[2].baseBranch, "factory/s1/01-l1");

    git(["checkout", "factory/s1/03-l3"]);
    assert.equal(fs.existsSync(path.join(tmp, "l1.txt")), true);
    assert.equal(fs.existsSync(path.join(tmp, "l3.txt")), true);
    assert.equal(fs.existsSync(path.join(tmp, "bad.txt")), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
