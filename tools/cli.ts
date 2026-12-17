import path from "node:path";
import { mineAuthorSkillIntoKb } from "./author-kb-miner.ts";
import type { IssueKind, TargetProductId } from "./board-store.ts";
import { listIssues, listStacks } from "./board-store.ts";
import { renderFactoryBoardHtml, serveFactoryBoard } from "./board-server.ts";
import { mineCanonicalBaselineIntoKb } from "./kb-miner.ts";
import { runMetaEvolutionSweep } from "./meta-evolver.ts";
import { createAndScheduleSprintIssue } from "./sprint-board.ts";
import {
  buildRemoteAdoPipelineCommand,
  runLocalVallyEval,
  validateEvalYamlRuntimeReadiness,
} from "./vally-runner.ts";
import { FACTORY_ROOT } from "./workflow-state.ts";

async function main() {
  const [command = "status", ...rest] = process.argv.slice(2);

  if (command === "mine-baseline") {
    const res = mineCanonicalBaselineIntoKb(FACTORY_ROOT);
    console.log(JSON.stringify({ status: "ok", ...res }, null, 2));
    return;
  }

  if (command === "mine-author") {
    const srcIdx = rest.indexOf("--specs-root");
    const defaultWt = path.join(FACTORY_ROOT, "state", "worktrees", "s01-pilot");
    const specsCheckoutPath =
      srcIdx >= 0 ? rest[srcIdx + 1] : defaultWt;
    const res = mineAuthorSkillIntoKb({ specsCheckoutPath, factoryRoot: FACTORY_ROOT });
    console.log(JSON.stringify({ status: "ok", ...res }, null, 2));
    return;
  }

  if (command === "file-issue") {
    const argVal = (flag: string) => {
      const idx = rest.indexOf(flag);
      return idx >= 0 ? rest[idx + 1] : undefined;
    };
    const title = argVal("--title");
    const body = argVal("--body") ?? "";
    const target = (argVal("--target") ?? "assessment") as TargetProductId;
    const kind = (argVal("--kind") ?? "skill-gap") as Exclude<IssueKind, "epic">;
    const dryRun = rest.includes("--dry-run");
    if (!title) {
      throw new Error("file-issue requires --title <title> [--body <markdown>] [--target assessment|author] [--kind skill-gap|eval-case|...] [--dry-run]");
    }
    const created = createAndScheduleSprintIssue({ title, body, target, kind }, { factoryRoot: FACTORY_ROOT, dryRun });
    console.log(JSON.stringify({ status: "ok", ...created }, null, 2));
    return;
  }

  if (command === "check-eval-yaml") {
    const idx = rest.indexOf("--file");
    if (idx < 0 || !rest[idx + 1]) {
      throw new Error("check-eval-yaml requires --file <path-to-eval.yaml>");
    }
    const file = path.resolve(rest[idx + 1]);
    const fsMod = await import("node:fs");
    const check = validateEvalYamlRuntimeReadiness(fsMod.readFileSync(file, "utf8"), path.basename(file));
    console.log(JSON.stringify(check, null, 2));
    if (!check.valid) process.exit(1);
    return;
  }

  if (command === "run-vally") {
    const argVal = (flag: string) => {
      const idx = rest.indexOf(flag);
      return idx >= 0 ? rest[idx + 1] : undefined;
    };
    const worktreePath = argVal("--worktree") ?? path.join(FACTORY_ROOT, "state", "worktrees", "s01-pilot");
    const evalSpec = argVal("--eval");
    const outputDir = argVal("--output-dir") ?? path.join(FACTORY_ROOT, "state", "runs", `vally-${Date.now()}`);
    const model = argVal("--model");
    if (!evalSpec) {
      throw new Error("run-vally requires --eval <path-relative-to-.github/skills>");
    }
    const verdict = runLocalVallyEval({ worktreePath, evalSpecs: [evalSpec], outputDir, model }, FACTORY_ROOT);
    console.log(JSON.stringify(verdict, null, 2));
    if (!verdict.passed) process.exit(1);
    return;
  }

  if (command === "ado-eval-cmd") {
    const argVal = (flag: string) => {
      const idx = rest.indexOf(flag);
      return idx >= 0 ? rest[idx + 1] : undefined;
    };
    const target = (argVal("--target") ?? "assessment") as TargetProductId;
    const branchName = argVal("--branch") ?? "main";
    const skillBranch = argVal("--skill-branch");
    const noSkill = rest.includes("--no-skill");
    console.log(JSON.stringify(buildRemoteAdoPipelineCommand({ target, branchName, skillBranch, noSkill }), null, 2));
    return;
  }

  if (command === "evolve") {
    const res = runMetaEvolutionSweep(FACTORY_ROOT);
    console.log(JSON.stringify({ status: "ok", ...res }, null, 2));
    return;
  }

  if (command === "render-board") {
    const file = renderFactoryBoardHtml(FACTORY_ROOT);
    console.log(JSON.stringify({ status: "ok", boardHtml: file }, null, 2));
    return;
  }

  if (command === "serve-board") {
    const portArgIdx = rest.indexOf("--port");
    const port = portArgIdx >= 0 ? Number(rest[portArgIdx + 1]) : 0;
    const { url } = await serveFactoryBoard(FACTORY_ROOT, port);
    console.log(`Factory Operator Board listening at ${url}`);
    return;
  }

  if (command === "status") {
    const issues = listIssues(FACTORY_ROOT);
    const stacks = listStacks(FACTORY_ROOT);
    console.log(
      JSON.stringify(
        {
          factoryRoot: FACTORY_ROOT,
          issueCount: issues.length,
          issuesByStatus: issues.reduce<Record<string, number>>((acc, i) => {
            acc[i.status] = (acc[i.status] ?? 0) + 1;
            return acc;
          }, {}),
          stackCount: stacks.length,
          stacks: stacks.map((s) => ({
            stackId: s.stackId,
            title: s.title,
            layerCount: s.layers.length,
            tipGate: s.stackTipGate ?? null,
          })),
        },
        null,
        2,
      ),
    );
    return;
  }

  throw new Error(
    `Unknown command '${command}'. Supported: status | file-issue | check-eval-yaml | run-vally | ado-eval-cmd | mine-baseline | mine-author | evolve | render-board | serve-board`,
  );
}

void main();
