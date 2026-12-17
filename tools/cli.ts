import path from "node:path";
import { mineAuthorSkillIntoKb } from "./author-kb-miner.ts";
import { listIssues, listStacks } from "./board-store.ts";
import { renderFactoryBoardHtml, serveFactoryBoard } from "./board-server.ts";
import { mineCanonicalBaselineIntoKb } from "./kb-miner.ts";
import { runMetaEvolutionSweep } from "./meta-evolver.ts";
import { FACTORY_ROOT, loadFactoryConfig } from "./workflow-state.ts";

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
    `Unknown command '${command}'. Supported: status | mine-baseline | mine-author | evolve | render-board | serve-board`,
  );
}

void main();
