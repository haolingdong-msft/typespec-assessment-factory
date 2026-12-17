import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { DraftStack } from "../tools/board-store.ts";
import { createIssue } from "../tools/board-store.ts";
import {
  resolveCurrentSprintIteration,
  validateSprintIssueRequest,
} from "../tools/sprint-board.ts";
import {
  buildRemoteAdoPipelineCommand,
  isPrereleaseNodeVersion,
  parseVallyResultsJsonl,
  validateEvalYamlRuntimeReadiness,
} from "../tools/vally-runner.ts";
import {
  proveAuthorFixtureBaselineFailsForcedChecks,
  validateAuthorEvalSpec,
} from "../tools/author-eval-validator.ts";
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
  validatePrBodyLinksSprintIssue,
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

test("classifyChangedPaths supports azure-typespec-author (+ sdk-naming) and blocks cross-target mixing", () => {
  assert.deepEqual(
    classifyChangedPaths([
      ".github/skills/azure-typespec-author/evaluate/evals/001099.eval.yaml",
      ".github/skills/azure-typespec-author/evaluate/fixtures/001099/main.tsp",
    ]),
    { target: "author", classification: "eval-only", reasons: [] },
  );

  assert.deepEqual(
    classifyChangedPaths([
      ".github/skills/azure-typespec-author/SKILL.md",
      ".github/skills/azure-typespec-author/references/validation.md",
    ]),
    { target: "author", classification: "skill-production-only", reasons: [] },
  );

  assert.equal(
    classifyChangedPaths([
      ".github/skills/azure-typespec-author/SKILL.md",
      ".github/skills/azure-typespec-author/evaluate/evals/001005.eval.yaml",
    ]).classification,
    "mixed-forbidden",
  );

  assert.equal(
    classifyChangedPaths([
      ".github/skills/azure-typespec-assessment/SKILL.md",
      ".github/skills/azure-typespec-author/SKILL.md",
    ]).classification,
    "cross-target-forbidden",
  );
});

test("author-eval-validator catches local MCP overrides, missing guards, and vacuous starting fixtures", () => {
  const badYaml = `
name: azure-typespec-author-eval
agent_environment: azsdk-mcp-local
stimuli:
  - name: case-forced
    tags:
      suite: versioning
      mode: forced
    agent_environment:
      files:
        - src: ../fixtures/001/main.tsp
          dest: main.tsp
`;
  const badRes = validateAuthorEvalSpec(badYaml, "001.eval.yaml");
  assert.equal(badRes.valid, false);
  assert.ok(badRes.errors.some((e) => e.includes("azsdk-mcp-local")));
  assert.ok(badRes.errors.some((e) => e.includes("check-node-dependencies.ts")));
  assert.ok(badRes.errors.some((e) => e.includes("tsp compile")));

  const goodYaml = `
name: azure-typespec-author-eval
agent_environment: azsdk-mcp
stimuli:
  - name: case-forced
    tags:
      suite: versioning
      mode: forced
    agent_environment:
      files:
        - src: ../fixtures/001/main.tsp
          dest: main.tsp
        - src: ../scripts/check-node-dependencies.ts
          dest: check-node-dependencies.ts
    graders:
      - type: tool-calls
        config:
          disallowed:
            - azure-sdk-mcp-azsdk_typespec_generate_authoring_plan
      - type: run-command
        config:
          command: node check-node-dependencies.ts node_modules
      - type: run-command
        config:
          command: tsp compile .
`;
  const goodRes = validateAuthorEvalSpec(goodYaml, "001.eval.yaml");
  assert.equal(goodRes.valid, true, goodRes.errors.join("\n"));

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "author-fixture-proof-"));
  try {
    fs.writeFileSync(path.join(tmp, "main.tsp"), "namespace Microsoft.Widget;\n");
    const vacuous = proveAuthorFixtureBaselineFailsForcedChecks({
      fixtureDir: tmp,
      mustExistAfterEdit: ["main.tsp"],
    });
    assert.equal(vacuous.proven, false);

    const nonVacuous = proveAuthorFixtureBaselineFailsForcedChecks({
      fixtureDir: tmp,
      mustExistAfterEdit: ["examples/2026-05-01-preview/Get.json"],
      mustMatchInFileAfterEdit: [{ relativePath: "main.tsp", pattern: /2026-05-01-preview/ }],
    });
    assert.equal(nonVacuous.proven, true);
    assert.equal(nonVacuous.failingChecksCount, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("sprint-board blocks Epics, enforces Azure/azure-sdk-tools + View 48 label, and resolves @current Sprint", () => {
  const tmpFactory = fs.mkdtempSync(path.join(os.tmpdir(), "factory-no-epic-"));
  try {
    assert.throws(
      () =>
        createIssue(
          {
            title: "Forbidden Epic",
            kind: "epic",
            status: "filed",
            dependsOn: [],
            sourcePrs: [],
            linkedKbIds: [],
            acceptanceCriteria: [],
            allowedPaths: [],
            offLimitsPaths: [],
          },
          tmpFactory,
        ),
      /Epic issues is disabled/,
    );
  } finally {
    fs.rmSync(tmpFactory, { recursive: true, force: true });
  }

  const iterations = [
    { id: "b757ca89", title: "Sprint 27", startDate: "2026-11-30", duration: 21 },
    { id: "a273dcf8", title: "Sprint 28", startDate: "2026-12-21", duration: 21 },
  ];
  assert.equal(
    resolveCurrentSprintIteration(iterations, new Date("2026-12-17T08:00:00Z")).title,
    "Sprint 27",
  );
  assert.equal(
    resolveCurrentSprintIteration(iterations, new Date("2026-12-21T00:00:00Z")).title,
    "Sprint 28",
  );

  assert.equal(
    validateSprintIssueRequest({
      kind: "eval-case",
      issueRepo: "Azure/azure-sdk-tools",
      prRepo: "Azure/azure-rest-api-specs",
      labels: ["TypeSpec and Customization"],
    }).valid,
    true,
  );
  assert.equal(
    validateSprintIssueRequest({
      kind: "eval-case",
      issueRepo: "haolingdong-msft/typespec-assessment-factory",
      prRepo: "Azure/azure-rest-api-specs",
      labels: ["TypeSpec and Customization"],
    }).valid,
    false,
  );
  assert.equal(
    validateSprintIssueRequest({
      kind: "eval-case",
      issueRepo: "Azure/azure-sdk-tools",
      prRepo: "Azure/azure-rest-api-specs",
      labels: [],
    }).valid,
    false,
  );

  assert.equal(
    validatePrBodyLinksSprintIssue("Relates to Azure/azure-sdk-tools#17986").valid,
    false,
  );
  assert.equal(
    validatePrBodyLinksSprintIssue("Fix issue #17986").valid,
    false,
  );
  assert.deepEqual(
    validatePrBodyLinksSprintIssue("Fixes Azure/azure-sdk-tools#17986"),
    { valid: true, linkedIssues: [17986], errors: [] },
  );
});

test("vally-runner maps remote ADO pipeline IDs (8404, 8426, 8427) and parses results.jsonl verdicts", () => {
  const assessCmd = buildRemoteAdoPipelineCommand({
    target: "assessment",
    branchName: "factory/s02/05-case-46679-complete-coverage",
    skillBranch: "factory/s01/03-fix-tspconfig-coverage",
  });
  assert.equal(assessCmd.definitionId, 8404);
  assert.ok(assessCmd.command.includes("SkillBranch=factory/s01/03-fix-tspconfig-coverage"));

  const authorForced = buildRemoteAdoPipelineCommand({
    target: "author",
    branchName: "factory/author-01",
  });
  assert.equal(authorForced.definitionId, 8426);

  const authorNoSkill = buildRemoteAdoPipelineCommand({
    target: "author",
    branchName: "factory/author-01",
    noSkill: true,
  });
  assert.equal(authorNoSkill.definitionId, 8427);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vally-jsonl-"));
  try {
    const file = path.join(tmp, "results.jsonl");
    fs.writeFileSync(
      file,
      [
        JSON.stringify({ stimulus: "case-1", passed: true, score: 1 }),
        JSON.stringify({ stimulus: "case-2", passed: false, score: 0, error: "oracle mismatch" }),
      ].join("\n"),
    );
    const parsed = parseVallyResultsJsonl(file);
    assert.equal(parsed.totalTrials, 2);
    assert.equal(parsed.passedTrials, 1);
    assert.equal(parsed.failedStimuli.length, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  assert.equal(isPrereleaseNodeVersion("v27.0.0-alpha.0.0.0"), true);
  assert.equal(isPrereleaseNodeVersion("v26.12.1"), false);
  assert.equal(validateEvalYamlRuntimeReadiness("defaults:\n  model: gpt-5.4\n").valid, false);
  assert.equal(
    validateEvalYamlRuntimeReadiness(
      "name: azure-typespec-assessment\nstimuli:\n  - environment:\n      skills:\n        - ..\n",
    ).valid,
    false,
  );
  assert.equal(
    validateEvalYamlRuntimeReadiness("command: npx --yes tsx scripts/run.ts\n").valid,
    false,
  );
  assert.equal(validateEvalYamlRuntimeReadiness("defaults:\n  model: gpt-6.1-terra\n").valid, true);
});





