import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { TargetProductId } from "./board-store.ts";
import { FACTORY_ROOT, loadFactoryConfig } from "./workflow-state.ts";

export type LocalVallyRunOptions = {
  worktreePath: string;
  evalSpecs: string[]; // relative to .github/skills, e.g. "azure-typespec-assessment/evals/cases/001-safe-new-version.eval.yaml"
  outputDir: string;
  model?: string;
  workers?: number;
  useHostCopilotHome?: boolean;
};

export type LocalVallyVerdict = {
  passed: boolean;
  exitCode: number | null;
  totalTrials: number;
  passedTrials: number;
  resultsJsonlPath?: string;
  failedStimuli: { stimulus: string; reason: string }[];
};

const RETIRED_VALLY_MODELS = new Set(["gpt-5.4", "gpt-4o", "gpt-4o-mini"]);

export function validateEvalYamlRuntimeReadiness(
  evalYamlText: string,
  fileName: string = "case.eval.yaml",
  options: { target?: TargetProductId } = {},
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  for (const field of ["model", "judge_model"]) {
    const match = evalYamlText.match(new RegExp(`^\\s*${field}:\\s*"?([^"\\s#]+)"?`, "m"));
    if (match && RETIRED_VALLY_MODELS.has(match[1])) {
      errors.push(
        `${fileName}: '${field}: ${match[1]}' is retired/unavailable in copilot-sdk; use 'gpt-6.1-terra' or 'gpt-5.6-sol'.`,
      );
    }
  }
  const isAssessment =
    options.target === "assessment" ||
    fileName.includes("assessment") ||
    /azure-typespec-assessment/.test(evalYamlText);
  if (isAssessment && /^\s*skills:\s*$/m.test(evalYamlText)) {
    errors.push(
      `${fileName}: omit 'environment.skills' in azure-typespec-assessment evals so Vally inherits '--skill-dir' with the repository pnpm workspace intact.`,
    );
  }
  if (/\bnpx(?:\s+--yes)?\s+tsx\b/.test(evalYamlText)) {
    errors.push(
      `${fileName}: never invoke 'npx tsx' in eval commands/prompts; run TypeScript scripts directly via Node >=24 ('node ...').`,
    );
  }
  return { valid: errors.length === 0, errors };
}

export function isPrereleaseNodeVersion(versionString: string): boolean {
  return /-(?:alpha|beta|rc|nightly|canary)/i.test(versionString);
}

export function resolveStableNodeExecutable(
  currentExecPath: string = process.execPath,
  currentVersion: string = process.version,
): { nodePath: string; prependPathDir?: string } {
  if (!isPrereleaseNodeVersion(currentVersion)) {
    return { nodePath: currentExecPath };
  }

  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    const wingetRoot = path.join(localAppData, "Microsoft", "WinGet", "Packages");
    if (fs.existsSync(wingetRoot)) {
      const stack = [wingetRoot];
      while (stack.length > 0) {
        const dir = stack.pop()!;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            stack.push(full);
          } else if (entry.name.toLowerCase() === "node.exe") {
            const ver = spawnSync(full, ["-v"], { encoding: "utf8", windowsHide: true }).stdout.trim();
            const major = Number(/^v(\d+)\./.exec(ver)?.[1] ?? 0);
            if (major >= 24 && !isPrereleaseNodeVersion(ver)) {
              return { nodePath: full, prependPathDir: path.dirname(full) };
            }
          }
        }
      }
    }
  }

  return { nodePath: currentExecPath };
}

function findResultsJsonl(dir: string): string | undefined {
  if (!fs.existsSync(dir)) return undefined;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = findResultsJsonl(full);
      if (nested) return nested;
    } else if (entry.name === "results.jsonl") {
      return full;
    }
  }
  return undefined;
}

export function parseVallyResultsJsonl(jsonlFile: string): {
  totalTrials: number;
  passedTrials: number;
  failedStimuli: { stimulus: string; reason: string }[];
} {
  const lines = fs
    .readFileSync(jsonlFile, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let totalTrials = 0;
  let passedTrials = 0;
  const failedStimuli: { stimulus: string; reason: string }[] = [];

  for (const line of lines) {
    const row = JSON.parse(line) as Record<string, any>;
    if (row.type && row.type !== "trial" && row.passed === undefined && row.score === undefined) {
      continue;
    }
    totalTrials += 1;
    const passed = Boolean(row.passed ?? (typeof row.score === "number" ? row.score >= 1 : false));
    if (passed) {
      passedTrials += 1;
    } else {
      failedStimuli.push({
        stimulus: String(row.stimulus ?? row.name ?? "unknown"),
        reason: String(row.error ?? JSON.stringify(row.graders ?? row.graderResults ?? "failed")),
      });
    }
  }

  return { totalTrials, passedTrials, failedStimuli };
}

export function runLocalVallyEval(
  options: LocalVallyRunOptions,
  factoryRoot: string = FACTORY_ROOT,
): LocalVallyVerdict {
  const cfg = loadFactoryConfig(factoryRoot);
  const vallyCli = path.join(
    cfg.targetRepository.localPath,
    "eng",
    "common",
    "scripts",
    "eval",
    "node_modules",
    "@microsoft",
    "vally-cli",
    "dist",
    "index.js",
  );
  const skillsDir = path.join(path.resolve(options.worktreePath), ".github", "skills");
  fs.mkdirSync(options.outputDir, { recursive: true });

  const args = [vallyCli, "eval"];
  for (const spec of options.evalSpecs) {
    args.push("-e", spec);
  }
  args.push(
    "--skill-dir",
    skillsDir,
    "--workers",
    String(options.workers ?? 1),
    "--max-retries",
    "0",
    "--output",
    "jsonl",
    "--output-dir",
    path.resolve(options.outputDir),
  );
  if (options.model) {
    args.push("--model", options.model);
  }

  const { nodePath, prependPathDir } = resolveStableNodeExecutable();
  const env = { ...process.env };
  if (prependPathDir) {
    env.PATH = `${prependPathDir}${path.delimiter}${env.PATH ?? ""}`;
  }
  if (options.useHostCopilotHome !== false) {
    env.EVALUATE_USE_HOST_COPILOT_HOME = "1";
  }

  const res = spawnSync(nodePath, args, {
    cwd: skillsDir,
    env,
    encoding: "utf8",
    windowsHide: true,
  });

  const resultsJsonlPath = findResultsJsonl(options.outputDir);
  if (!resultsJsonlPath) {
    return {
      passed: false,
      exitCode: res.status,
      totalTrials: 0,
      passedTrials: 0,
      failedStimuli: [
        {
          stimulus: options.evalSpecs.join(", "),
          reason: `No results.jsonl produced (exit ${res.status}): ${(res.stderr || res.stdout).slice(-600)}`,
        },
      ],
    };
  }

  const parsed = parseVallyResultsJsonl(resultsJsonlPath);
  return {
    passed: parsed.totalTrials > 0 && parsed.passedTrials === parsed.totalTrials,
    exitCode: res.status,
    totalTrials: parsed.totalTrials,
    passedTrials: parsed.passedTrials,
    resultsJsonlPath,
    failedStimuli: parsed.failedStimuli,
  };
}

export function buildRemoteAdoPipelineCommand(options: {
  target: TargetProductId;
  branchName: string;
  skillBranch?: string;
  noSkill?: boolean;
  factoryRoot?: string;
}): { definitionId: number; command: string[] } {
  const cfg = loadFactoryConfig(options.factoryRoot ?? FACTORY_ROOT) as Record<string, any>;
  const targetCfg = cfg.targetRepository.targets[options.target];
  const ado = targetCfg.adoPipelines;
  const definitionId = Number(
    options.noSkill && ado.noSkillDefinitionId ? ado.noSkillDefinitionId : ado.benchmarkDefinitionId,
  );

  const cmd = [
    "az",
    "pipelines",
    "run",
    "--org",
    String(ado.org),
    "--project",
    String(ado.project),
    "--id",
    String(definitionId),
    "--branch",
    options.branchName,
  ];
  if (options.skillBranch) {
    cmd.push("--parameters", `SkillBranch=${options.skillBranch}`);
  }
  return { definitionId, command: cmd };
}
