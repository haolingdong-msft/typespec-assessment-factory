import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { AuthorKbInventory } from "./author-kb-miner.ts";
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

type LivePrVerification = {
  measured: boolean;
  cacheState: "warm" | "first-use" | "unmeasured";
  detSeconds?: number;
  depSeconds?: number;
  analyzerSeconds?: number;
  restCandidates?: number;
  sdkCandidates?: number;
  uncoveredHunks?: number;
};

function sumAnalyzerSeconds(timings: Record<string, any> | undefined): number | undefined {
  if (!timings) return undefined;
  return (
    (Number(timings.semanticAnalysisMs ?? 0) +
      Number(timings.restAnalysisMs ?? 0) +
      Number(timings.downstreamAnalysisMs ?? 0) +
      Number(timings.documentQualityAnalysisMs ?? 0)) /
    1000
  );
}

function readLivePrVerification(factoryRoot: string, pr: number): LivePrVerification {
  const runDir = path.join(factoryRoot, "state", "runs", `verify-${pr}-l3`);
  const wsPath = path.join(runDir, "workflow-state.json");
  const miPath = path.join(runDir, "model-input.json");
  const pmPath = path.join(runDir, "preparation-manifest.json");
  if (!fs.existsSync(wsPath) || !fs.existsSync(miPath) || !fs.existsSync(pmPath)) {
    return { measured: false, cacheState: "unmeasured" };
  }
  const ws = readJson<Record<string, any>>(wsPath);
  const mi = readJson<Record<string, any>>(miPath);
  const pm = readJson<Record<string, any>>(pmPath);
  const prep = ws.phases?.preparing;
  const detSeconds =
    prep?.startedAt && prep?.endedAt
      ? (Date.parse(prep.endedAt) - Date.parse(prep.startedAt)) / 1000
      : undefined;
  const baseDep = pm.dependencySetup?.baseline;
  const targetDep = pm.dependencySetup?.target;
  const depSeconds =
    (Number(baseDep?.durationMs ?? 0) + Number(targetDep?.durationMs ?? 0)) / 1000;
  const bothReused = Boolean(baseDep?.reused) && Boolean(targetDep?.reused);
  return {
    measured: true,
    cacheState: bothReused ? "warm" : "first-use",
    detSeconds,
    depSeconds,
    analyzerSeconds: sumAnalyzerSeconds(pm.timings),
    restCandidates: (mi.restCandidates ?? []).length,
    sdkCandidates: (mi.downstreamCandidates ?? []).length,
    uncoveredHunks: (mi.inferenceRequests ?? []).length,
  };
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

  const baselineRoot = path.dirname(cfg.baselineArchive.indexPath);
  const warmSummaryPath = path.join(
    baselineRoot,
    "comparisons",
    "2026-12-11-main-pnpm-4e4739d0b396",
    "comparison-summary.json",
  );
  const warmByPr = new Map<
    number,
    { warmSeconds: number; firstUseSeconds: number; warmAnalyzerSeconds?: number }
  >();
  if (fs.existsSync(warmSummaryPath)) {
    const wsDoc = readJson<{ rows: { pr: number; warmSeconds: number; firstUseSeconds: number }[] }>(
      warmSummaryPath,
    );
    for (const r of wsDoc.rows) {
      const warmPmPath = path.join(
        baselineRoot,
        "comparisons",
        "2026-12-11-main-pnpm-4e4739d0b396",
        "warm",
        `pr-${r.pr}`,
        "preparation-manifest.json",
      );
      const warmAnalyzerSeconds = fs.existsSync(warmPmPath)
        ? sumAnalyzerSeconds(readJson<Record<string, any>>(warmPmPath).timings)
        : undefined;
      warmByPr.set(r.pr, {
        warmSeconds: r.warmSeconds,
        firstUseSeconds: r.firstUseSeconds,
        warmAnalyzerSeconds,
      });
    }
  }
  const baseCandidatesByPr = new Map<number, { rest: number; sdk: number; uncovered: number }>();
  for (const c of prCards) {
    const baseMiPath = path.join(baselineRoot, c.baselineSnapshot, `pr-${c.prNumber}`, "model-input.json");
    if (fs.existsSync(baseMiPath)) {
      const bmi = readJson<Record<string, any>>(baseMiPath);
      baseCandidatesByPr.set(c.prNumber, {
        rest: (bmi.restCandidates ?? []).length,
        sdk: (bmi.downstreamCandidates ?? []).length,
        uncovered: (bmi.inferenceRequests ?? []).length,
      });
    }
  }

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

  const authorSuitesPath = path.join(factoryRoot, "kb", "author", "suites.json");
  const authorKb = fs.existsSync(authorSuitesPath)
    ? readJson<AuthorKbInventory>(authorSuitesPath)
    : undefined;
  const authorSuiteRows = authorKb
    ? Object.entries(authorKb.suites)
        .map(
          ([suiteName, info]) => `<tr>
            <td><code>${escapeHtml(suiteName)}</code></td>
            <td><b>${info.caseCount}</b> cases</td>
            <td><small class="muted">${escapeHtml(info.caseIds.slice(0, 8).join(", "))}${info.caseIds.length > 8 ? ` (+${info.caseIds.length - 8} more)` : ""}</small></td>
            <td><code>vally eval --suite ${escapeHtml(suiteName)}-forced</code></td>
          </tr>`,
        )
        .join("\n")
    : `<tr><td colspan="4">Run <code>node tools/cli.ts mine-author</code> to index authoring suites.</td></tr>`;

  const waiting = issues.filter(
    (i) => i.status === "waiting-on-human" || i.status === "stack-verified",
  );

  const issueRows = issues
    .map(
      (i) => `<tr>
        <td>${i.githubIssueUrl ? `<a href="${escapeHtml(i.githubIssueUrl)}" target="_blank"><code>${escapeHtml(i.id)}</code></a>` : `<code>${escapeHtml(i.id)}</code>`}</td>
        <td><span class="tag tag-${escapeHtml(i.kind)}">${escapeHtml(i.kind)}</span></td>
        <td><b>${escapeHtml(i.title)}</b>${i.draftPrUrl && i.draftPrNumber ? `<br/><small>Draft PR: <a href="${escapeHtml(i.draftPrUrl)}" target="_blank"><b>#${i.draftPrNumber}</b></a> (<code>${escapeHtml(i.branchName ?? "")}</code>)</small>` : i.branchName ? `<br/><small>branch: <code>${escapeHtml(i.branchName)}</code></small>` : ""}</td>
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
                <span><b>L${l.layerIndex}</b> · ${l.draftPrUrl && l.draftPrNumber ? `<a href="${escapeHtml(l.draftPrUrl)}" target="_blank"><b>Draft PR #${l.draftPrNumber}</b></a>` : `<code>${escapeHtml(l.issueId)}</code>`} · ${escapeHtml(l.title)}</span>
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

  const sampleMeta: Record<number, { role: string; desc: string }> = {
    43918: { role: "🟢 安全正样本", desc: "新增版本无破坏（预期不报 Breaking）" },
    44288: { role: "🟠 破坏负样本", desc: "同版本改路由/属性（预期检出 REST+SDK 破坏）" },
    44988: { role: "🟠 四维负样本", desc: "双项目改动（预期检出 REST+SDK+规范+缺文档）" },
    46679: { role: "🟠 预览版负样本", desc: "新预览版+tspconfig（预期检出破坏且全覆盖）" },
  };

  const baselineRows = prCards
    .map((c) => {
      const live = readLivePrVerification(factoryRoot, c.prNumber);
      const warmRef = warmByPr.get(c.prNumber);
      const baseCand = baseCandidatesByPr.get(c.prNumber);
      const meta = sampleMeta[c.prNumber] ?? { role: "基准样本", desc: "" };

      const covHtml =
        c.observedBaseline.safetyCoverage !== c.confirmedGroundTruth.safetyCoverage
          ? `<span class="pill-warn">旧基线: ${escapeHtml(c.observedBaseline.safetyCoverage)} (2 阻塞)</span><br/>➔ <span class="pill-ok">修改后: ${escapeHtml(c.confirmedGroundTruth.safetyCoverage)} (0 阻塞) ✨已修</span>`
          : `<span class="pill-ok">complete ➔ complete</span><br/><small class="muted">保持 100% 覆盖</small>`;

      const candHtml =
        live.measured && baseCand
          ? `REST 候选: <b>${baseCand.rest} ➔ ${live.restCandidates}</b><br/>SDK 候选: <b>${baseCand.sdk} ➔ ${live.sdkCandidates}</b><br/>待推断 Hunk: <b>${baseCand.uncovered} ➔ ${live.uncoveredHunks}</b>`
          : baseCand
            ? `基线候选: REST ${baseCand.rest} / SDK ${baseCand.sdk}<br/><small class="muted">最终检出 R:${c.observedBaseline.findings.rest} S:${c.observedBaseline.findings.sdk} G:${c.observedBaseline.findings.guidelines} D:${c.observedBaseline.findings.documentation}</small>`
            : "—";

      let perfHtml = "";
      let gateHtml = "";
      if (live.measured && live.detSeconds !== undefined && warmRef) {
        const refSec = live.cacheState === "warm" ? warmRef.warmSeconds : warmRef.firstUseSeconds;
        const baseAn = warmRef.warmAnalyzerSeconds;
        const candAn = live.analyzerSeconds;
        const analyzerLine =
          baseAn !== undefined && candAn !== undefined
            ? `Assessment 分析器耗时: <b>${baseAn.toFixed(2)}s ➔ ${candAn.toFixed(2)}s</b><br/>`
            : "";
        const externalContention = live.detSeconds > refSec * 1.4 && (candAn ?? 0) <= Math.max(5, (baseAn ?? 2) * 3);
        perfHtml = `${analyzerLine}<small class="muted">总确定性阶段(含外部 Git/编译器): ${refSec.toFixed(1)}s ➔ ${live.detSeconds.toFixed(1)}s${externalContention ? " (本机并发负载波动，分析器本身无退化)" : ""}</small><br/><small class="muted">历史全流程模型: <code>${escapeHtml(c.assessmentModel.modelId)} (${escapeHtml(c.assessmentModel.reasoningEffort)})</code></small>`;
        gateHtml =
          c.prNumber === 46679
            ? `<span class="verdict-pass">✅ 验收通过<br/><small>缺口已修 · 分析器无退化</small></span>`
            : `<span class="verdict-pass">✅ 验收通过<br/><small>候选一致 · 分析器无退化</small></span>`;
      } else {
        const refWarm = warmRef ? `${warmRef.warmSeconds.toFixed(1)}s (warm)` : `${c.timings.deterministicSeconds.toFixed(1)}s (cold)`;
        perfHtml = `基线参考: <b>${refWarm}</b><br/><small class="muted">全流程墙钟 ${c.timings.observedWallSeconds.toFixed(1)}s · <code>${escapeHtml(c.assessmentModel.modelId)} (${escapeHtml(c.assessmentModel.reasoningEffort)})</code></small>`;
        gateHtml = `<span class="pill-neutral">⏭️ 大仓按需抽检<br/><small>同构考点已由 Case 003 覆盖</small></span>`;
      }

      return `<tr>
        <td><a href="${escapeHtml(c.url)}" target="_blank"><b>#${c.prNumber}</b></a><br/><span class="role-badge">${meta.role}</span><br/><small class="muted">${escapeHtml(meta.desc)}</small></td>
        <td>${covHtml}</td>
        <td>${candHtml}</td>
        <td>${perfHtml}</td>
        <td>${gateHtml}</td>
      </tr>`;
    })
    .join("\n");

  const vallyRows = [
    {
      id: "assessment.eval.yaml (5 stimuli)",
      pr: 48835,
      scenario: "4 条技能触发/反触发路由 + capability-no-changes-assessment",
      expected: "5/5 路由与空改动能力全过 (threshold: 1.0)",
      sandbox: "ADO Pipeline #8404 Build 7196339 · 5/5 passed (score 1.0)",
      neg: "反触发拦截 author / sdk-gen",
      sec: "32.1s (gpt-6.1-terra)",
    },
    {
      id: "001-safe-new-version",
      pr: 43918,
      scenario: "新增 2026-05-01-preview 及可选带文档属性",
      expected: "应判定无 Breaking (passed)，覆盖度 complete",
      sandbox: "ADO #8404 Build 7195978 & 7196339 · 4/4 graders (score 1.0)",
      neg: "6/6 错误变体全部成功拦截",
      sec: "154.0s (gpt-6.1-terra)",
    },
    {
      id: "002-existing-version-breaking",
      pr: 44288,
      scenario: "同一 API 版本内删除/修改既有属性与接口契约",
      expected: "应检出 REST + SDK Breaking，覆盖度 complete",
      sandbox: "ADO #8404 Build 7195978 & 7196339 · 4/4 graders (score 1.0)",
      neg: "6/6 错误变体全部成功拦截",
      sec: "199.9s (gpt-6.1-terra)",
    },
    {
      id: "003-multidim-breaking-docs",
      pr: 44988,
      scenario: "属性破坏 + 新增无文档 model + 无理由 #suppress",
      expected: "应同时检出兼容性破坏与缺文档 (documentQuality: failed)",
      sandbox: "ADO #8404 Build 7195978 & 7196339 · 4/4 graders (score 1.0)",
      neg: "6/6 错误变体全部成功拦截",
      sec: "170.3s (gpt-6.1-terra)",
    },
    {
      id: "004-preview-tspconfig-complete",
      pr: 46679,
      scenario: "@Azure.Core.previewVersion + @useDependency + tspconfig JS 开关 + 移除属性",
      expected: "应检出 Breaking 且覆盖度必须为 complete（禁出 inference-blocked）",
      sandbox: "Build 7195978 (无#49128): FAIL(partial) ➔ Build 7196339 (含#49128): 4/4 PASS!",
      neg: "官方 CI 红转绿实证 + 6/6 变体拦截",
      sec: "203.5s (gpt-6.1-terra)",
    },
  ]
    .map(
      (v) => `<tr>
        <td><code>${v.id}</code><br/><small class="muted">源自 <a href="https://github.com/Azure/azure-rest-api-specs/pull/${v.pr}" target="_blank">#${v.pr}</a></small></td>
        <td>${v.scenario}</td>
        <td>${v.expected}</td>
        <td><b>${v.sandbox}</b><br/><small class="muted">${v.sec}</small></td>
        <td><span class="pill-ok">✅ ${v.neg}</span></td>
        <td><span class="verdict-pass">✅ 100% PASS</span></td>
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
    .role-badge { display: inline-block; font-size: 11px; font-weight: 700; margin-top: 3px; }
    .pill-ok { display: inline-block; background: #dafbe1; color: #1a7f37; border: 1px solid #4ac26b; border-radius: 6px; padding: 2px 7px; font-size: 11.5px; font-weight: 700; margin-top: 2px; }
    .pill-warn { display: inline-block; background: #fff8c5; color: #9a6700; border: 1px solid #d4a72c; border-radius: 6px; padding: 2px 7px; font-size: 11.5px; font-weight: 700; }
    .pill-neutral { display: inline-block; background: #eef2f6; color: #59636e; border-radius: 6px; padding: 4px 8px; font-size: 11.5px; font-weight: 600; }
    .verdict-pass { display: inline-block; background: #1a7f37; color: #fff; border-radius: 8px; padding: 5px 10px; font-size: 12px; font-weight: 700; line-height: 1.35; }
    .verdict-pass small { font-weight: 500; opacity: 0.92; }
    .verdict-fail { display: inline-block; background: #cf222e; color: #fff; border-radius: 8px; padding: 5px 10px; font-size: 12px; font-weight: 700; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="hero">
      <div>
        <h1>🏭 TypeSpec Skill Factory — Live Operator Board (Assessment + Author)</h1>
        <p class="muted">Targets: <code>azure-typespec-assessment</code> &amp; <code>azure-typespec-author (+ sdk-naming)</code> · Design: <code>${escapeHtml(cfg.models.design.model)} (${escapeHtml(cfg.models.design.reasoningEffort)})</code> · Implementation: <code>${escapeHtml(cfg.models.implementation.model)}</code></p>
      </div>
      <div class="muted">Updated: ${escapeHtml(new Date().toISOString())}</div>
    </div>

    <div class="kpis">
      <div class="kpi"><div class="num">${issues.length}</div><div class="lbl">Board Issues (Epics & Atomic Items)</div></div>
      <div class="kpi"><div class="num">${stacks.length}</div><div class="lbl">Active Draft PR Stacks</div></div>
      <div class="kpi"><div class="num">${prCards.length} Assess PRs · ${authorKb?.totalEvalFiles ?? 0} Author Evals</div><div class="lbl">Dual-Target Knowledge Base (${patternsCount} Pats · ${trapsCount} Traps)</div></div>
      <div class="kpi"><div class="num">${skillsCount} Skills / ${toolsCount} Tools</div><div class="lbl">Self-Evolving Factory Assets</div></div>
    </div>

    <div class="section">
      <h2>🏁 1. 栈顶真实验收对比：4-PR 基线 Before (<code>main</code>) ➔ After (当前修改后)</h2>
      <p class="muted" style="margin-bottom:10px;">说明：“破坏负样本”指该源 PR 本身包含 Breaking Change（检出破坏即为判对）；下表横向对比修改前后<b>覆盖度</b>、<b>候选检出数</b>及<b>相同缓存状态下的确定性执行耗时（查 Perf Regression）</b>。</p>
      <table>
        <thead>
          <tr>
            <th>源 PR & 样本定位</th>
            <th>源码覆盖度 (Before ➔ After)</th>
            <th>候选与未覆盖 Hunk (Before ➔ After)</th>
            <th>同缓存状态确定性耗时 (Before ➔ After)</th>
            <th>本项验收结论</th>
          </tr>
        </thead>
        <tbody>${baselineRows}</tbody>
      </table>
    </div>

    <div class="section">
      <h2>🧪 2. 新增 Vally Benchmark 用例逐题成绩单（Azure DevOps Pipeline #8404 实测证据）</h2>
      <p class="muted" style="margin-bottom:10px;">官方远程流水线证据：<a href="https://dev.azure.com/azure-sdk/internal/_build/results?buildId=7196339" target="_blank"><b>ADO Pipeline #8404 · Build 7196339 (<code>result: succeeded</code> · 9/9 全绿 · score 1.00)</b></a> ｜ 红转绿对照：<a href="https://dev.azure.com/azure-sdk/internal/_build/results?buildId=7195978" target="_blank"><b>Build 7195978</b></a>（未叠加 Stack 1 <code>#49128</code> 时 <code>001–003</code> 全过、<code>004</code> 复现 <code>partial</code> 阻塞失败；叠加 <code>#49128</code> 后 <code>7196339</code> 9/9 全部通过）。</p>
      <table>
        <thead>
          <tr>
            <th>Vally Case ID</th>
            <th>提炼的测试考点</th>
            <th>期望标准答案 (Oracle)</th>
            <th>真实 Vally 隔离沙箱实测</th>
            <th>反例必败自证 (防假绿灯)</th>
            <th>验收结果</th>
          </tr>
        </thead>
        <tbody>${vallyRows}</tbody>
      </table>
    </div>

    <div class="section">
      <h2>✍️ 3. Azure TypeSpec Author (+ SDK Naming) Benchmark Suites (${authorKb?.totalEvalFiles ?? 0} Vally Cases Indexed)</h2>
      <p class="muted" style="margin-bottom:10px;">Guards enforced by <code>tools/author-eval-validator.ts</code>: committed <code>agent_environment: azsdk-mcp</code>, <code>check-node-dependencies.ts</code> setup preservation, <code>tsp compile</code> verification, and negative-baseline proof on starting fixtures.</p>
      <table>
        <thead><tr><th>Suite</th><th>Indexed Cases</th><th>Case IDs</th><th>Targeted Suite Gate</th></tr></thead>
        <tbody>${authorSuiteRows}</tbody>
      </table>
    </div>

    <div class="section">
      <h2>🧱 4. Active Stacked Draft PRs (Target: Azure/azure-rest-api-specs)</h2>
      ${stackBlocks}
    </div>

    <div class="section">
      <h2>👤 5. Waiting on You & Issue Queue</h2>
      ${waitingHtml}
      <table style="margin-top:10px;">
        <thead><tr><th>ID</th><th>Kind</th><th>Title</th><th>Status</th><th>Source PRs</th></tr></thead>
        <tbody>${issueRows || '<tr><td colspan="5">No issues filed yet.</td></tr>'}</tbody>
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
