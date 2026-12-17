import { spawnSync } from "node:child_process";
import type { IssueKind, TargetProductId } from "./board-store.ts";
import { createIssue } from "./board-store.ts";
import { FACTORY_ROOT, loadFactoryConfig } from "./workflow-state.ts";

export type SprintIteration = {
  id: string;
  title: string;
  startDate: string; // YYYY-MM-DD
  duration: number; // days
};

export type SprintIssueSpec = {
  title: string;
  body: string;
  target: TargetProductId;
  kind: Exclude<IssueKind, "epic">;
  labels?: string[];
  assignee?: string;
  sourcePrs?: number[];
  acceptanceCriteria?: string[];
};

/**
 * Pure deterministic resolver for the active `@current` Sprint iteration on a given UTC/local date.
 * Falls back to the nearest upcoming sprint if between iterations.
 */
export function resolveCurrentSprintIteration(
  iterations: SprintIteration[],
  referenceDate: Date = new Date(),
): SprintIteration {
  if (iterations.length === 0) {
    throw new Error("No Sprint iterations configured on Project 865.");
  }

  const refDayMs = Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate(),
  );

  const sorted = [...iterations].sort((a, b) => a.startDate.localeCompare(b.startDate));
  for (const it of sorted) {
    const [y, m, d] = it.startDate.split("-").map(Number);
    const startMs = Date.UTC(y, m - 1, d);
    const endExclusiveMs = startMs + it.duration * 24 * 60 * 60 * 1000;
    if (refDayMs >= startMs && refDayMs < endExclusiveMs) {
      return it;
    }
  }

  const upcoming = sorted.find((it) => {
    const [y, m, d] = it.startDate.split("-").map(Number);
    return Date.UTC(y, m - 1, d) > refDayMs;
  });
  return upcoming ?? sorted[sorted.length - 1];
}

export function validateSprintIssueRequest(
  req: { kind: string; issueRepo: string; prRepo: string; labels: string[] },
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (req.kind === "epic") {
    errors.push("Epic creation is prohibited: create atomic issues directly.");
  }
  if (req.issueRepo !== "Azure/azure-sdk-tools") {
    errors.push(
      `Invalid issue repository '${req.issueRepo}': issues must always be created in 'Azure/azure-sdk-tools'.`,
    );
  }
  if (req.prRepo !== "Azure/azure-rest-api-specs") {
    errors.push(
      `Invalid PR repository '${req.prRepo}': PRs must always be created in 'Azure/azure-rest-api-specs'.`,
    );
  }
  if (!req.labels.includes("TypeSpec and Customization")) {
    errors.push(
      "Missing required label 'TypeSpec and Customization' needed by Project 865 View 48 filter.",
    );
  }
  return { valid: errors.length === 0, errors };
}

function runGh(args: string[]): string {
  const res = spawnSync("gh", args, { encoding: "utf8", windowsHide: true });
  if (res.status !== 0) {
    throw new Error(`gh ${args.join(" ")} failed:\n${res.stderr || res.stdout}`);
  }
  return res.stdout.trim();
}

export function fetchProjectSprintIterations(
  org: string,
  projectNumber: number,
): SprintIteration[] {
  const query = `
    query($org: String!, $num: Int!) {
      organization(login: $org) {
        projectV2(number: $num) {
          fields(first: 30) {
            nodes {
              ... on ProjectV2IterationField {
                name
                configuration {
                  iterations {
                    id
                    title
                    startDate
                    duration
                  }
                }
              }
            }
          }
        }
      }
    }
  `;
  const raw = runGh([
    "api",
    "graphql",
    "-f",
    `query=${query}`,
    "-f",
    `org=${org}`,
    "-F",
    `num=${projectNumber}`,
  ]);
  const parsed = JSON.parse(raw);
  const nodes: any[] = parsed?.data?.organization?.projectV2?.fields?.nodes ?? [];
  const sprintNode = nodes.find((n) => n && n.name === "Sprint" && n.configuration?.iterations);
  if (!sprintNode) {
    throw new Error(`Sprint iteration field not found on ${org} Project #${projectNumber}.`);
  }
  return sprintNode.configuration.iterations as SprintIteration[];
}

export function createAndScheduleSprintIssue(
  spec: SprintIssueSpec,
  options: { factoryRoot?: string; dryRun?: boolean; now?: Date } = {},
): {
  issueRepo: string;
  prTargetRepo: string;
  labels: string[];
  sprint?: SprintIteration;
  githubIssueUrl?: string;
  projectItemId?: string;
  localIssueId: string;
} {
  const factoryRoot = options.factoryRoot ?? FACTORY_ROOT;
  const cfg = loadFactoryConfig(factoryRoot) as Record<string, any>;
  const tracking = cfg.issueTracking;
  const issueRepo = String(tracking.repository);
  const prTargetRepo = `${cfg.targetRepository.owner}/${cfg.targetRepository.repo}`;
  const labels = [...new Set([...(tracking.requiredLabels ?? []), ...(spec.labels ?? [])])];

  const check = validateSprintIssueRequest({
    kind: spec.kind,
    issueRepo,
    prRepo: prTargetRepo,
    labels,
  });
  if (!check.valid) {
    throw new Error(`Sprint issue validation failed:\n- ${check.errors.join("\n- ")}`);
  }

  const localIssue = createIssue(
    {
      target: spec.target,
      title: spec.title,
      kind: spec.kind,
      status: "ready",
      track: "fast-track",
      dependsOn: [],
      sourcePrs: spec.sourcePrs ?? [],
      linkedKbIds: [],
      acceptanceCriteria: spec.acceptanceCriteria ?? [spec.body],
      allowedPaths: [],
      offLimitsPaths: ["specification/"],
    },
    factoryRoot,
  );

  if (options.dryRun) {
    return {
      issueRepo,
      prTargetRepo,
      labels,
      localIssueId: localIssue.id,
    };
  }

  const iterations = fetchProjectSprintIterations(
    tracking.sprintBoard.org,
    tracking.sprintBoard.projectNumber,
  );
  const currentSprint = resolveCurrentSprintIteration(iterations, options.now ?? new Date());

  const createArgs = [
    "issue",
    "create",
    "--repo",
    issueRepo,
    "--title",
    spec.title,
    "--body",
    spec.body,
  ];
  for (const lbl of labels) {
    createArgs.push("--label", lbl);
  }
  const assignee = spec.assignee ?? tracking.defaultAssignee;
  if (assignee) {
    createArgs.push("--assignee", assignee);
  }
  const githubIssueUrl = runGh(createArgs);

  const nodeRaw = runGh([
    "issue",
    "view",
    githubIssueUrl,
    "--json",
    "id",
  ]);
  const contentId = JSON.parse(nodeRaw).id as string;

  const addMutation = `
    mutation($projectId: ID!, $contentId: ID!) {
      addProjectV2ItemById(input: { projectId: $projectId, contentId: $contentId }) {
        item { id }
      }
    }
  `;
  const addRes = JSON.parse(
    runGh([
      "api",
      "graphql",
      "-f",
      `query=${addMutation}`,
      "-f",
      `projectId=${tracking.sprintBoard.projectId}`,
      "-f",
      `contentId=${contentId}`,
    ]),
  );
  const projectItemId = addRes.data.addProjectV2ItemById.item.id as string;

  const setSprintMutation = `
    mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $iterationId: String!) {
      updateProjectV2ItemFieldValue(input: {
        projectId: $projectId,
        itemId: $itemId,
        fieldId: $fieldId,
        value: { iterationId: $iterationId }
      }) {
        projectV2Item { id }
      }
    }
  `;
  runGh([
    "api",
    "graphql",
    "-f",
    `query=${setSprintMutation}`,
    "-f",
    `projectId=${tracking.sprintBoard.projectId}`,
    "-f",
    `itemId=${projectItemId}`,
    "-f",
    `fieldId=${tracking.sprintBoard.sprintFieldId}`,
    "-f",
    `iterationId=${currentSprint.id}`,
  ]);

  const setStatusMutation = `
    mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $optionId: String!) {
      updateProjectV2ItemFieldValue(input: {
        projectId: $projectId,
        itemId: $itemId,
        fieldId: $fieldId,
        value: { singleSelectOptionId: $optionId }
      }) {
        projectV2Item { id }
      }
    }
  `;
  runGh([
    "api",
    "graphql",
    "-f",
    `query=${setStatusMutation}`,
    "-f",
    `projectId=${tracking.sprintBoard.projectId}`,
    "-f",
    `itemId=${projectItemId}`,
    "-f",
    `fieldId=${tracking.sprintBoard.statusFieldId}`,
    "-f",
    `optionId=${tracking.sprintBoard.statusOptions.todo}`,
  ]);

  return {
    issueRepo,
    prTargetRepo,
    labels,
    sprint: currentSprint,
    githubIssueUrl,
    projectItemId,
    localIssueId: localIssue.id,
  };
}
