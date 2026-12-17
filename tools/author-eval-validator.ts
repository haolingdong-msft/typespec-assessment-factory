import fs from "node:fs";
import path from "node:path";

export type AuthorEvalValidationResult = {
  valid: boolean;
  errors: string[];
};

/**
 * Deterministic preflight validator for `.github/skills/azure-typespec-author/evaluate/evals/*.eval.yaml`.
 */
export function validateAuthorEvalSpec(
  evalYamlText: string,
  evalFileName: string = "case.eval.yaml",
): AuthorEvalValidationResult {
  const errors: string[] = [];

  const envMatch = evalYamlText.match(/^agent_environment:\s*([^\s#]+)/m);
  if (!envMatch) {
    errors.push(`${evalFileName}: missing root 'agent_environment: azsdk-mcp'.`);
  } else if (envMatch[1] !== "azsdk-mcp") {
    errors.push(
      `${evalFileName}: invalid committed agent_environment '${envMatch[1]}' (must be 'azsdk-mcp', never local overrides like azsdk-mcp-local).`,
    );
  }

  if (/azsdk-mcp-(?:mock-)?local/.test(evalYamlText)) {
    errors.push(
      `${evalFileName}: contains local-only environment reference 'azsdk-mcp-local' or 'azsdk-mcp-mock-local'.`,
    );
  }

  const modes = [...evalYamlText.matchAll(/^\s*mode:\s*"?([A-Za-z0-9_-]+)"?/gm)].map((m) => m[1]);
  if (modes.length === 0) {
    errors.push(`${evalFileName}: stimuli must declare tags.mode (e.g., trigger, forced, no-skill).`);
  }

  const stagesFixtureTsp = /src:\s*\.\.\/fixtures\/[^\n]+\.tsp\b/.test(evalYamlText);
  if (stagesFixtureTsp && modes.includes("forced")) {
    if (!/check-node-dependencies\.ts/.test(evalYamlText)) {
      errors.push(
        `${evalFileName}: forced source-authoring evals staging .tsp fixtures must verify dependency preservation with check-node-dependencies.ts.`,
      );
    }
    if (!/tsp compile/.test(evalYamlText)) {
      errors.push(
        `${evalFileName}: forced source-authoring evals staging .tsp fixtures must include a 'tsp compile' grader.`,
      );
    }
  }

  if (
    stagesFixtureTsp &&
    !/disallowed:[\s\S]*?azsdk_typespec_generate_authoring_plan/.test(evalYamlText)
  ) {
    errors.push(
      `${evalFileName}: authoring evals should disallow deprecated 'azsdk_typespec_generate_authoring_plan'.`,
    );
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Slide 7 Negative-Baseline Proof ("Every check must be able to fail") for Authoring Fixtures:
 * Confirms that an unedited starting authoring fixture does NOT already satisfy the post-edit
 * target expectations (file-exists, file-not-exists, and required content patterns), ensuring
 * an agent that makes no edits deterministically FAILS the forced eval.
 */
export function proveAuthorFixtureBaselineFailsForcedChecks(options: {
  fixtureDir: string;
  mustExistAfterEdit?: string[];
  mustNotExistAfterEdit?: string[];
  mustMatchInFileAfterEdit?: { relativePath: string; pattern: RegExp }[];
}): { proven: boolean; failingChecksCount: number; errors: string[] } {
  const fixtureDir = path.resolve(options.fixtureDir);
  let failingChecksCount = 0;

  for (const rel of options.mustExistAfterEdit ?? []) {
    if (!fs.existsSync(path.join(fixtureDir, rel))) {
      failingChecksCount += 1;
    }
  }

  for (const rel of options.mustNotExistAfterEdit ?? []) {
    if (fs.existsSync(path.join(fixtureDir, rel))) {
      failingChecksCount += 1;
    }
  }

  for (const rule of options.mustMatchInFileAfterEdit ?? []) {
    const file = path.join(fixtureDir, rule.relativePath);
    if (!fs.existsSync(file)) {
      failingChecksCount += 1;
      continue;
    }
    const content = fs.readFileSync(file, "utf8");
    if (!rule.pattern.test(content)) {
      failingChecksCount += 1;
    }
  }

  if (failingChecksCount === 0) {
    return {
      proven: false,
      failingChecksCount: 0,
      errors: [
        `Vacuous authoring fixture at ${fixtureDir}: unedited starting fixture already satisfies all specified post-edit checks!`,
      ],
    };
  }

  return { proven: true, failingChecksCount, errors: [] };
}
