import path from "node:path";
import { mineAuthorSkillIntoKb } from "./author-kb-miner.ts";
import type { IssueKind, TargetProductId } from "./board-store.ts";
import { listIssues, listStacks } from "./board-store.ts";
import { renderFactoryBoardHtml, serveFactoryBoard } from "./board-server.ts";
import { mineCanonicalBaselineIntoKb } from "./kb-miner.ts";
import { runMetaEvolutionSweep } from "./meta-evolver.ts";
import { createAndScheduleSprintIssue } from "./sprint-board.ts";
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
    `Unknown command '${command}'. Supported: status | file-issue | mine-baseline | mine-author | evolve | render-board | serve-board`,
  );
}

void main();
