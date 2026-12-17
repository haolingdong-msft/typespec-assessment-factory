import { spawnSync } from "node:child_process";
import type { DraftStack, StackLayer, TargetProductId } from "./board-store.ts";

export type LayerScopeClassification =
  | "eval-only"
  | "skill-production-only"
  | "docs-only"
  | "mixed-forbidden"
  | "cross-target-forbidden"
  | "specification-pollution-forbidden"
  | "empty";

export function classifyChangedPaths(changedPaths: string[]): {
  target?: TargetProductId;
  classification: LayerScopeClassification;
  reasons: string[];
} {
  const normalized = changedPaths.map((p) => p.replaceAll("\\", "/").replace(/^\/+/, ""));
  if (normalized.length === 0) {
    return { classification: "empty", reasons: ["No changed files detected."] };
  }

  const touchesSpecification = normalized.filter((p) => p.startsWith("specification/"));
  if (touchesSpecification.length > 0) {
    return {
      classification: "specification-pollution-forbidden",
      reasons: [
        `Layer touches public specification/ paths (${touchesSpecification.join(", ")}), which violates INVARIANTS.md #3.`,
      ],
    };
  }

  const assessmentPrefix = ".github/skills/azure-typespec-assessment/";
  const authorPrefix = ".github/skills/azure-typespec-author/";
  const namingPrefix = ".github/skills/azure-typespec-sdk-naming/";

  const touchesAssessment = normalized.filter((p) => p.startsWith(assessmentPrefix));
  const touchesAuthorFamily = normalized.filter(
    (p) => p.startsWith(authorPrefix) || p.startsWith(namingPrefix),
  );

  if (touchesAssessment.length > 0 && touchesAuthorFamily.length > 0) {
    return {
      classification: "cross-target-forbidden",
      reasons: [
        `Layer mixes azure-typespec-assessment files (${touchesAssessment.length}) with azure-typespec-author/sdk-naming files (${touchesAuthorFamily.length}). Keep each PR stack scoped to a single target skill!`,
      ],
    };
  }

  if (touchesAuthorFamily.length > 0) {
    const touchesAuthorEval = touchesAuthorFamily.filter((p) =>
      p.startsWith(`${authorPrefix}evaluate/`),
    );
    const touchesAuthorDocsOnly = touchesAuthorFamily.filter(
      (p) => p.endsWith("/README.md") || p.includes("/docs/"),
    );
    const touchesAuthorProd = touchesAuthorFamily.filter(
      (p) => !p.startsWith(`${authorPrefix}evaluate/`) && !touchesAuthorDocsOnly.includes(p),
    );

    if (touchesAuthorEval.length > 0 && touchesAuthorProd.length > 0) {
      return {
        target: "author",
        classification: "mixed-forbidden",
        reasons: [
          `Layer mixes azure-typespec-author evaluate/ benchmark files (${touchesAuthorEval.length}) with production skill/refinement files (${touchesAuthorProd.length}). Split into separate atomic PR layers!`,
        ],
      };
    }
    if (touchesAuthorEval.length > 0) {
      return { target: "author", classification: "eval-only", reasons: [] };
    }
    if (touchesAuthorDocsOnly.length === normalized.length) {
      return { target: "author", classification: "docs-only", reasons: [] };
    }
    return { target: "author", classification: "skill-production-only", reasons: [] };
  }

  const touchesEval = normalized.filter((p) => p.startsWith(`${assessmentPrefix}evals/`));
  const touchesDocsOnly = normalized.filter((p) => p.startsWith(`${assessmentPrefix}docs/`));
  const touchesSkillProd = normalized.filter(
    (p) =>
      p.startsWith(assessmentPrefix) &&
      !p.startsWith(`${assessmentPrefix}evals/`) &&
      !p.startsWith(`${assessmentPrefix}docs/`),
  );

  if (touchesEval.length > 0 && touchesSkillProd.length > 0) {
    return {
      target: "assessment",
      classification: "mixed-forbidden",
      reasons: [
        `Layer mixes Vally benchmark files (${touchesEval.length}) with Assessment production skill/test files (${touchesSkillProd.length}). Split into separate atomic PR layers!`,
      ],
    };
  }

  if (touchesEval.length > 0 && touchesSkillProd.length === 0) {
    return { target: "assessment", classification: "eval-only", reasons: [] };
  }
  if (touchesDocsOnly.length === normalized.length) {
    return { target: "assessment", classification: "docs-only", reasons: [] };
  }
  return { target: "assessment", classification: "skill-production-only", reasons: [] };
}

export function renderStackedDraftPrBody(options: {
  stack: DraftStack;
  currentLayer: StackLayer;
  sdkToolsIssueNumber: number;
  summaryBullets: string[];
  validationCommands: { command: string; result: string }[];
}): string {
  if (!Number.isInteger(options.sdkToolsIssueNumber) || options.sdkToolsIssueNumber <= 0) {
    throw new Error(
      "Every PR must specify a valid positive sdkToolsIssueNumber so 'Fixes Azure/azure-sdk-tools#<number>' links the PR to its Sprint board issue.",
    );
  }
  const navRows = options.stack.layers
    .filter((l) => l.status !== "ejected")
    .map((l) => {
      const pointer = l.layerIndex === options.currentLayer.layerIndex ? "👉 " : "   ";
      const prRef = l.draftPrNumber ? `#${l.draftPrNumber}` : `\`${l.branchName}\``;
      const tipTag =
        l.layerIndex === options.stack.layers[options.stack.layers.length - 1]?.layerIndex
          ? " *(Stack Tip)*"
          : "";
      return `- ${pointer}**L${l.layerIndex}** (${prRef}): ${l.title}${tipTag}`;
    })
    .join("\n");

  const bullets = options.summaryBullets.map((b) => `- ${b}`).join("\n");
  const validations = options.validationCommands
    .map((v) => `- \`${v.command}\` — **${v.result}**`)
    .join("\n");

  return [
    `## Summary`,
    bullets,
    ``,
    `Fixes Azure/azure-sdk-tools#${options.sdkToolsIssueNumber}`,
    ``,
    `## Draft PR Stack (\`${options.stack.stackId}\`)`,
    `Base: \`${options.stack.baseRef}\` (\`${options.stack.baseCommit.slice(0, 12)}\`)`,
    navRows,
    ``,
    `## Validation`,
    validations,
    ``,
    `<!-- Managed by typespec-assessment-factory; copilot-assessment intentionally omitted per workspace setting -->`,
  ].join("\n");
}

export function validatePrBodyLinksSprintIssue(prBody: string): {
  valid: boolean;
  linkedIssues: number[];
  errors: string[];
} {
  const matches = [
    ...prBody.matchAll(
      /\b(?:Fix|Fixes|Fixed|Close|Closes|Closed|Resolve|Resolves|Resolved):?\s+(?:Azure\/azure-sdk-tools#|https:\/\/github\.com\/Azure\/azure-sdk-tools\/issues\/)(\d+)\b/gi,
    ),
  ].map((m) => Number(m[1]));
  if (matches.length === 0) {
    return {
      valid: false,
      linkedIssues: [],
      errors: [
        "PR body is missing 'Fixes Azure/azure-sdk-tools#<number>' (non-closing mentions like 'Relates to' or 'Fix issue #N' do not link PRs on GitHub).",
      ],
    };
  }
  return { valid: true, linkedIssues: [...new Set(matches)], errors: [] };
}

export function linkStackedPullRequestToIssue(options: {
  prRepo: string;
  prNumber: number;
  issueRepo: string;
  issueNumber: number;
}): void {
  const prRes = spawnSync(
    "gh",
    ["pr", "view", String(options.prNumber), "--repo", options.prRepo, "--json", "id"],
    { encoding: "utf8", windowsHide: true },
  );
  if (prRes.status !== 0) {
    throw new Error(`Failed to resolve PR node ID for ${options.prRepo}#${options.prNumber}: ${prRes.stderr}`);
  }
  const issueRes = spawnSync(
    "gh",
    ["issue", "view", String(options.issueNumber), "--repo", options.issueRepo, "--json", "id"],
    { encoding: "utf8", windowsHide: true },
  );
  if (issueRes.status !== 0) {
    throw new Error(`Failed to resolve Issue node ID for ${options.issueRepo}#${options.issueNumber}: ${issueRes.stderr}`);
  }
  const prId = JSON.parse(prRes.stdout).id as string;
  const issueId = JSON.parse(issueRes.stdout).id as string;
  const mut = spawnSync(
    "gh",
    [
      "api",
      "graphql",
      "-f",
      "query=mutation($issueId:ID!,$prId:ID!){addCloseIssueReferences(input:{issueId:$issueId,pullRequestIds:[$prId]}){clientMutationId}}",
      "-f",
      `issueId=${issueId}`,
      "-f",
      `prId=${prId}`,
    ],
    { encoding: "utf8", windowsHide: true },
  );
  if (mut.status !== 0) {
    throw new Error(`addCloseIssueReferences failed for ${options.prRepo}#${options.prNumber}: ${mut.stderr}`);
  }
}

/**
 * Deterministic binary search over stack layers [0 .. layers.length - 1]
 * to pinpoint the FIRST layer index where `checkLayer(layer)` returns false (regression).
 */
export async function bisectStackRegression<T>(
  layers: T[],
  passesGate: (layer: T, index: number) => Promise<boolean> | boolean,
): Promise<number | null> {
  if (layers.length === 0) return null;
  let low = 0;
  let high = layers.length - 1;
  let firstFailing: number | null = null;

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const ok = await passesGate(layers[mid], mid);
    if (!ok) {
      firstFailing = mid;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }
  return firstFailing;
}

/**
 * Ejects offending layer `ejectIndex` from a local git branch chain by rebasing subsequent
 * branches onto the parent of the ejected branch (`git rebase --onto <newBase> <ejectedBranch> <childBranch>`).
 */
export function ejectLayerFromGitStack(
  worktreePath: string,
  stack: DraftStack,
  ejectLayerIndex: number,
): DraftStack {
  const active = stack.layers.filter((l) => l.status !== "ejected");
  const pos = active.findIndex((l) => l.layerIndex === ejectLayerIndex);
  if (pos === -1) {
    throw new Error(`Layer ${ejectLayerIndex} not found among active layers in stack ${stack.stackId}.`);
  }

  const target = active[pos];
  let previousRef = pos === 0 ? stack.baseCommit : active[pos - 1].branchName;
  let oldUpstream = target.branchName;

  for (let i = pos + 1; i < active.length; i += 1) {
    const downstream = active[i];
    const rebase = spawnSync(
      "git",
      ["--no-pager", "rebase", "--onto", previousRef, oldUpstream, downstream.branchName],
      { cwd: worktreePath, encoding: "utf8", windowsHide: true },
    );
    if (rebase.status !== 0) {
      spawnSync("git", ["--no-pager", "rebase", "--abort"], { cwd: worktreePath, windowsHide: true });
      throw new Error(
        `Failed to restack ${downstream.branchName} onto ${previousRef} while ejecting ${target.branchName}:\n${rebase.stderr || rebase.stdout}`,
      );
    }
    const newSha = spawnSync("git", ["--no-pager", "rev-parse", downstream.branchName], {
      cwd: worktreePath,
      encoding: "utf8",
      windowsHide: true,
    }).stdout.trim();
    oldUpstream = downstream.branchName;
    downstream.baseBranch = pos === 0 && i === pos + 1 ? stack.baseRef : previousRef;
    downstream.headSha = newSha;
    previousRef = downstream.branchName;
  }

  target.status = "ejected";
  return stack;
}
