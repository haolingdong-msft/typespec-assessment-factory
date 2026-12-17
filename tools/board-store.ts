import fs from "node:fs";
import path from "node:path";
import { atomicWriteJson, FACTORY_ROOT, readJson } from "./workflow-state.ts";

export type TargetProductId = "assessment" | "author";

export type IssueKind =
  | "epic"
  | "eval-harness"
  | "eval-case"
  | "skill-gap"
  | "regression"
  | "evolve-kb"
  | "evolve-skill"
  | "evolve-tool";

export type IssueStatus =
  | "filed"
  | "clarifying"
  | "experimenting"
  | "ready"
  | "claimed"
  | "local-verified"
  | "judged"
  | "in-draft-stack"
  | "stack-verified"
  | "ejected-regression"
  | "waiting-on-human"
  | "done";

export type WaitingQuestion = {
  question: string;
  whyItMatters: string;
  recommendedAnswer: string;
  resolvedAnswer?: string;
};

export type JudgeVerdict = {
  headSha: string;
  judgeModel: string;
  reasoningEffort: string;
  approved: boolean;
  summary: string;
  findings: { code: string; file?: string; line?: number; message: string }[];
  recordedAt: string;
};

export type FactoryIssue = {
  id: string;
  number: number;
  target?: TargetProductId;
  title: string;
  kind: IssueKind;
  status: IssueStatus;
  track?: "fast-track" | "experiment-track";
  parentEpicId?: string;
  dependsOn: string[];
  sourcePrs: number[];
  linkedKbIds: string[];
  acceptanceCriteria: string[];
  allowedPaths: string[];
  offLimitsPaths: string[];
  stackId?: string;
  branchName?: string;
  draftPrNumber?: number;
  draftPrUrl?: string;
  waitingOnYou?: WaitingQuestion;
  verdicts: JudgeVerdict[];
  githubIssueUrl?: string;
  createdAt: string;
  updatedAt: string;
};

export type StackLayer = {
  layerIndex: number;
  issueId: string;
  title: string;
  branchName: string;
  baseBranch: string;
  headSha?: string;
  changedFilesCount?: number;
  diffLinesCount?: number;
  localCheckPassed: boolean;
  negativeVariantCheckPassed: boolean;
  freshJudgeApproved: boolean;
  draftPrNumber?: number;
  draftPrUrl?: string;
  status: "pending" | "building" | "verified" | "in-stack" | "ejected";
};

export type DraftStack = {
  stackId: string;
  target?: TargetProductId;
  epicId: string;
  title: string;
  baseRef: string;
  baseCommit: string;
  layers: StackLayer[];
  stackTipGate?: {
    evaluatedHeadSha: string;
    vallyPassed: boolean;
    vallySummary: string;
    baselineRunRequired: boolean;
    baselinePassed?: boolean;
    baselineSummary?: string;
    spawnedIssueIds: string[];
    evaluatedAt: string;
  };
  createdAt: string;
  updatedAt: string;
};

function ensureBoardDirs(factoryRoot: string): {
  issuesDir: string;
  stacksDir: string;
  counterFile: string;
} {
  const issuesDir = path.join(factoryRoot, "board", "issues");
  const stacksDir = path.join(factoryRoot, "board", "stacks");
  const counterFile = path.join(factoryRoot, "board", "counter.json");
  fs.mkdirSync(issuesDir, { recursive: true });
  fs.mkdirSync(stacksDir, { recursive: true });
  return { issuesDir, stacksDir, counterFile };
}

function nextIssueNumber(counterFile: string): number {
  const current = fs.existsSync(counterFile)
    ? readJson<{ lastIssueNumber: number }>(counterFile).lastIssueNumber
    : 0;
  const next = current + 1;
  atomicWriteJson(counterFile, { lastIssueNumber: next });
  return next;
}

export function createIssue(
  input: Omit<FactoryIssue, "id" | "number" | "verdicts" | "createdAt" | "updatedAt">,
  factoryRoot: string = FACTORY_ROOT,
): FactoryIssue {
  if (input.kind === "epic") {
    throw new Error(
      "Creating Epic issues is disabled (DEC-007): create atomic issues directly and schedule them to the current Sprint.",
    );
  }
  const { issuesDir, counterFile } = ensureBoardDirs(factoryRoot);
  const num = nextIssueNumber(counterFile);
  const id = `ISS-${String(num).padStart(3, "0")}`;
  const now = new Date().toISOString();
  const issue: FactoryIssue = {
    ...input,
    id,
    number: num,
    verdicts: [],
    createdAt: now,
    updatedAt: now,
  };
  atomicWriteJson(path.join(issuesDir, `${id}.json`), issue);
  return issue;
}

export function updateIssue(
  id: string,
  patch: Partial<FactoryIssue>,
  factoryRoot: string = FACTORY_ROOT,
): FactoryIssue {
  const { issuesDir } = ensureBoardDirs(factoryRoot);
  const filePath = path.join(issuesDir, `${id}.json`);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Factory issue not found: ${id}`);
  }
  const existing = readJson<FactoryIssue>(filePath);
  const updated: FactoryIssue = {
    ...existing,
    ...patch,
    id: existing.id,
    number: existing.number,
    updatedAt: new Date().toISOString(),
  };
  atomicWriteJson(filePath, updated);
  return updated;
}

export function listIssues(factoryRoot: string = FACTORY_ROOT): FactoryIssue[] {
  const { issuesDir } = ensureBoardDirs(factoryRoot);
  return fs
    .readdirSync(issuesDir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => readJson<FactoryIssue>(path.join(issuesDir, f)))
    .sort((a, b) => a.number - b.number);
}

export function saveStack(stack: DraftStack, factoryRoot: string = FACTORY_ROOT): DraftStack {
  const { stacksDir } = ensureBoardDirs(factoryRoot);
  const updated: DraftStack = {
    ...stack,
    updatedAt: new Date().toISOString(),
  };
  atomicWriteJson(path.join(stacksDir, `${stack.stackId}.json`), updated);
  return updated;
}

export function getStack(stackId: string, factoryRoot: string = FACTORY_ROOT): DraftStack {
  const { stacksDir } = ensureBoardDirs(factoryRoot);
  const filePath = path.join(stacksDir, `${stackId}.json`);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Stack not found: ${stackId}`);
  }
  return readJson<DraftStack>(filePath);
}

export function listStacks(factoryRoot: string = FACTORY_ROOT): DraftStack[] {
  const { stacksDir } = ensureBoardDirs(factoryRoot);
  return fs
    .readdirSync(stacksDir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => readJson<DraftStack>(path.join(stacksDir, f)))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
