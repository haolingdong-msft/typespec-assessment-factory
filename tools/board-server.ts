import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { listIssues, listStacks } from "./board-store.ts";
import type { PrKbCard } from "./kb-miner.ts";
import { atomicWriteFile, FACTORY_ROOT, loadFactoryConfig, readJson } from "./workflow-state.ts";

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function renderFactoryBoardHtml(factoryRoot: string = FACTORY_ROOT): string {
  const cfg = loadFactoryConfig(factoryRoot);
  const issues = listIssues(factoryRoot);
  const stacks = listStacks(factoryRoot);

  const prsDir = path.join(factoryRoot, "kb", "prs");
  const prCards: PrKbCard[] = fs.existsSync(prsDir)
    ? fs
        .readdirSync(prsDir)
        .filter((f) => f.endsWith(".json"))
        .map((f) => readJson<PrKbCard>(path.join(prsDir, f)))
        .sort((a, b) => a.prNumber - b.prNumber)
    : [];

  const patternsCount = fs.existsSync(path.join(factoryRoot, "kb", "patterns"))
    ? fs.readdirSync(path.join(factoryRoot, "kb", "patterns")).filter((f) => f.endsWith(".json")).length
    : 0;
  const trapsCount = fs.existsSync(path.join(factoryRoot, "kb", "traps"))
    ? fs.readdirSync(path.join(factoryRoot, "kb", "traps")).filter((f) => f.endsWith(".json")).length
    : 0;
  const skillsCount = fs.existsSync(path.join(factoryRoot, ".github", "skills"))
    ? fs.readdirSync(path.join(factoryRoot, ".github", "skills")).length
    : 0;
  const toolsCount = fs.existsSync(path.join(factoryRoot, "tools"))
    ? fs.readdirSync(path.join(factoryRoot, "tools")).filter((f) => f.endsWith(".ts")).length
    : 0;

  const waiting = issues.filter(
    (i) => i.status === "waiting-on-human" || i.status === "stack-verified",
  );

  const issueRows = issues
    .map(
      (i) => `<tr>
        <td><code>${escapeHtml(i.id)}</code></td>
        <td><span class="tag tag-${escapeHtml(i.kind)}">${escapeHtml(i.kind)}</span></td>
        <td><b>${escapeHtml(i.title)}</b>${i.branchName ? `<br/><small>branch: <code>${escapeHtml(i.branchName)}</code></small>` : ""}</td>
        <td><span class="status status-${escapeHtml(i.status)}">${escapeHtml(i.status)}</span></td>
        <td>${i.sourcePrs.map((p) => `#${p}`).join(", ") || "—"}</td>
      </tr>`,
    )
    .join("\n");

  const stackBlocks = stacks.length
    ? stacks
        .map((s) => {
          const layersHtml = s.layers
            .map(
              (l) => `<div class="layer layer-${escapeHtml(l.status)}">
                <span><b>L${l.layerIndex}</b> · <code>${escapeHtml(l.issueId)}</code> · ${escapeHtml(l.title)}</span>
                <span>
                  <code>${escapeHtml(l.branchName)}</code>
                  ${l.localCheckPassed ? "✅ Local" : "⏳ Local"}
                  ${l.negativeVariantCheckPassed ? "✅ NegVariant" : "⏳ NegVariant"}
                  ${l.freshJudgeApproved ? "✅ Judge" : "⏳ Judge"}
                  <b>[${escapeHtml(l.status)}]</b>
                </span>
              </div>`,
            )
            .join("\n");
          const gateHtml = s.stackTipGate
            ? `<div class="tip-gate ${s.stackTipGate.vallyPassed ? "ok" : "bad"}">
                <b>Stack-Tip Gate (${escapeHtml(s.stackTipGate.evaluatedHeadSha.slice(0, 10))})</b>:
                Vally=${s.stackTipGate.vallyPassed ? "PASS" : "FAIL"} (${escapeHtml(s.stackTipGate.vallySummary)}) ·
                4-PR Baseline=${s.stackTipGate.baselineRunRequired ? (s.stackTipGate.baselinePassed ? "PASS" : "PENDING/FAIL") : "SKIPPED (eval-only stack)"}
              </div>`
            : `<div class="tip-gate">Stack-Tip Gate: awaiting stack tip completion</div>`;
          return `<div class="card">
            <h3>Stack <code>${escapeHtml(s.stackId)}</code> — ${escapeHtml(s.title)}</h3>
            <p class="muted">Base: <code>${escapeHtml(s.baseRef)}</code> (${escapeHtml(s.baseCommit.slice(0, 12))})</p>
            ${layersHtml}
            ${gateHtml}
          </div>`;
        })
        .join("\n")
    : `<p class="muted">No active Draft PR stacks yet.</p>`;

  const baselineRows = prCards
    .map(
      (c) => `<tr>
        <td><a href="${escapeHtml(c.url)}" target="_blank">#${c.prNumber}</a></td>
        <td><code>${escapeHtml(c.assessmentModel.modelId)}</code> (${escapeHtml(c.assessmentModel.reasoningEffort)})</td>
        <td>${escapeHtml(c.observedBaseline.safetyStatus)}</td>
        <td>${escapeHtml(c.observedBaseline.safetyCoverage)} → <b>${escapeHtml(c.confirmedGroundTruth.safetyCoverage)}</b></td>
        <td>R:${c.observedBaseline.findings.rest} / S:${c.observedBaseline.findings.sdk} / G:${c.observedBaseline.findings.guidelines} / D:${c.observedBaseline.findings.documentation}</td>
        <td>${c.timings.deterministicSeconds.toFixed(1)}s</td>
        <td>${c.timings.observedWallSeconds.toFixed(1)}s</td>
      </tr>`,
    )
    .join("\n");

  const waitingHtml = waiting.length
    ? waiting
        .map(
          (w) => `<div class="wait-card">
            <b>${escapeHtml(w.id)} · ${escapeHtml(w.title)}</b> (${escapeHtml(w.status)})
            ${
              w.waitingOnYou
                ? `<p><b>Question:</b> ${escapeHtml(w.waitingOnYou.question)}<br/>
                   <b>Why it matters:</b> ${escapeHtml(w.waitingOnYou.whyItMatters)}<br/>
                   <b>Recommended:</b> ${escapeHtml(w.waitingOnYou.recommendedAnswer)}</p>`
                : `<p class="muted">Ready for human review of Draft PR stack.</p>`
            }
          </div>`,
        )
        .join("\n")
    : `<p class="muted">0 items blocked on human input. Factory pipeline clear.</p>`;

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>TypeSpec Assessment Factory — Live Operator Board</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; margin: 0; padding: 20px; background: #f6f8fa; color: #1f2328; }
    .wrap { max-width: 1100px; margin: 0 auto; }
    .hero { background: #fff; border: 1px solid #d0d7de; border-radius: 12px; padding: 16px 20px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; }
    .hero h1 { margin: 0; font-size: 19px; }
    .muted { color: #59636e; font-size: 12.8px; margin: 4px 0 0; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 14px; }
    .kpi { background: #fff; border: 1px solid #d0d7de; border-radius: 10px; padding: 12px 14px; }
    .kpi .num { font-size: 22px; font-weight: 800; color: #0969da; }
    .kpi .lbl { font-size: 12px; color: #59636e; font-weight: 600; }
    .section { background: #fff; border: 1px solid #d0d7de; border-radius: 12px; padding: 16px 18px; margin-bottom: 14px; }
    .section h2 { margin: 0 0 10px; font-size: 15.5px; }
    table { width: 100%; border-collapse: collapse; font-size: 12.8px; }
    th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #eaeef2; vertical-align: top; }
    th { background: #f8fafc; font-weight: 700; }
    code { background: #eff2f5; padding: 1px 5px; border-radius: 4px; font-size: 11.8px; }
    .tag { display: inline-block; padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: 700; background: #ddf4ff; color: #0969da; }
    .tag-epic { background: #fbefff; color: #8250df; }
    .tag-skill-gap { background: #fff8c5; color: #9a6700; }
    .tag-eval-case { background: #dafbe1; color: #1a7f37; }
    .status { font-weight: 700; font-size: 11.8px; }
    .status-done, .status-stack-verified, .status-in-draft-stack, .status-judged { color: #1a7f37; }
    .layer { display: flex; justify-content: space-between; gap: 8px; padding: 8px 10px; border: 1px solid #d0d7de; border-radius: 8px; margin-top: 6px; font-size: 12.5px; background: #f8fafc; flex-wrap: wrap; }
    .tip-gate { margin-top: 8px; padding: 8px 10px; border-radius: 8px; background: #eef2f6; font-size: 12.5px; }
    .tip-gate.ok { background: #dafbe1; color: #1a7f37; }
    .tip-gate.bad { background: #ffebe9; color: #cf222e; }
    .wait-card { border: 1.5px solid #e0a800; background: #fffdf2; border-radius: 8px; padding: 10px 12px; margin-bottom: 8px; font-size: 12.8px; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="hero">
      <div>
        <h1>🏭 TypeSpec Assessment Factory — Live Operator Board</h1>
        <p class="muted">Design Model: <code>${escapeHtml(cfg.models.design.model)} (${escapeHtml(cfg.models.design.reasoningEffort)})</code> · Implementation Model: <code>${escapeHtml(cfg.models.implementation.model)}</code></p>
      </div>
      <div class="muted">Updated: ${escapeHtml(new Date().toISOString())}</div>
    </div>

    <div class="kpis">
      <div class="kpi"><div class="num">${issues.length}</div><div class="lbl">Board Issues (Epics & Atomic Items)</div></div>
      <div class="kpi"><div class="num">${stacks.length}</div><div class="lbl">Active Draft PR Stacks</div></div>
      <div class="kpi"><div class="num">${prCards.length} PRs / ${patternsCount} Pats / ${trapsCount} Traps</div><div class="lbl">Factory Knowledge Base (kb/)</div></div>
      <div class="kpi"><div class="num">${skillsCount} Skills / ${toolsCount} Tools</div><div class="lbl">Self-Evolving Factory Assets</div></div>
    </div>

    <div class="section">
      <h2>👤 1. Waiting on You (Exceptions & Ready Draft Stacks)</h2>
      ${waitingHtml}
    </div>

    <div class="section">
      <h2>🧱 2. Active Stacked Draft PRs (Target: Azure/azure-rest-api-specs)</h2>
      ${stackBlocks}
    </div>

    <div class="section">
      <h2>📋 3. Factory Issue Queue (GitHub-Isomorphic State Machine)</h2>
      <table>
        <thead><tr><th>ID</th><th>Kind</th><th>Title</th><th>Status</th><th>Source PRs</th></tr></thead>
        <tbody>${issueRows || '<tr><td colspan="5">No issues filed yet.</td></tr>'}</tbody>
      </table>
    </div>

    <div class="section">
      <h2>⏱️ 4. Canonical 4-PR Performance & Ground-Truth Baseline (${escapeHtml(prCards[0]?.baselineSnapshot ?? "latest")})</h2>
      <table>
        <thead><tr><th>PR</th><th>Baseline Model (Effort)</th><th>Verdict</th><th>Observed → Expected Coverage</th><th>Findings (R/S/G/D)</th><th>Deterministic (s)</th><th>Observed Wall (s)</th></tr></thead>
        <tbody>${baselineRows}</tbody>
      </table>
    </div>
  </div>
</body>
</html>`;

  const outFile = path.join(factoryRoot, "state", "factory-board.html");
  atomicWriteFile(outFile, html);
  return outFile;
}

export async function serveFactoryBoard(
  factoryRoot: string = FACTORY_ROOT,
  port: number = 0,
): Promise<{ server: http.Server; url: string }> {
  renderFactoryBoardHtml(factoryRoot);
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method !== "GET" || !["/", "/factory-board.html"].includes(reqUrl.pathname)) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found\n");
      return;
    }
    const htmlFile = renderFactoryBoardHtml(factoryRoot);
    res.writeHead(200, {
      "Cache-Control": "no-store",
      "Content-Type": "text/html; charset=utf-8",
    });
    fs.createReadStream(htmlFile).pipe(res);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });

  const addr = server.address();
  if (!addr || typeof addr === "string") {
    server.close();
    throw new Error("Unable to bind factory board server.");
  }

  return {
    server,
    url: `http://127.0.0.1:${addr.port}/factory-board.html`,
  };
}
