import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const FACTORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function sha256Buffer(value: string | NodeJS.ArrayBufferView): string {
  return `sha256:${crypto.createHash("sha256").update(value).digest("hex")}`;
}

export function sha256File(filePath: string): string {
  return sha256Buffer(fs.readFileSync(filePath));
}

export function atomicWriteFile(filePath: string, content: string | NodeJS.ArrayBufferView): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempPath, content);
  fs.renameSync(tempPath, filePath);
}

export function atomicWriteJson(filePath: string, value: unknown): void {
  atomicWriteFile(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

export function readJson<T = Record<string, unknown>>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
}

export function hashRelativeFiles(rootDir: string, relativePaths: string[]): Record<string, string> {
  const sorted = [...new Set(relativePaths)].sort();
  const out: Record<string, string> = {};
  for (const rel of sorted) {
    const abs = path.resolve(rootDir, rel);
    const normalizedRoot = path.resolve(rootDir);
    if (abs !== normalizedRoot && !abs.startsWith(`${normalizedRoot}${path.sep}`)) {
      throw new Error(`Path escapes root directory: ${rel}`);
    }
    if (!fs.existsSync(abs)) {
      throw new Error(`Missing required artifact: ${rel}`);
    }
    out[rel.replaceAll("\\", "/")] = sha256File(abs);
  }
  return out;
}

export function verifyRelativeFileHashes(
  rootDir: string,
  expectedHashes: Record<string, string>,
): string[] {
  const errors: string[] = [];
  for (const [rel, expected] of Object.entries(expectedHashes)) {
    const abs = path.resolve(rootDir, rel);
    if (!fs.existsSync(abs)) {
      errors.push(`Missing artifact: ${rel}`);
      continue;
    }
    const actual = sha256File(abs);
    if (actual !== expected) {
      errors.push(`Hash mismatch for ${rel}: expected ${expected}, got ${actual}`);
    }
  }
  return errors;
}

export type TargetProductConfig = {
  displayName: string;
  skillSubpath: string;
  companionSkillSubpaths: string[];
  productionSubpaths: string[];
  benchmarkSubpath: string;
  prTitlePrefix: string;
  stackTipGate: string;
};

export type FactoryConfig = {
  schemaVersion: number;
  factoryName: string;
  factoryRepository: string | null;
  targetRepository: {
    owner: string;
    repo: string;
    localPath: string;
    baseBranch: string;
    skillSubpath: string;
    targets?: Record<"assessment" | "author", TargetProductConfig>;
  };
  baselineArchive: {
    indexPath: string;
    canonicalPrs: number[];
  };
  models: {
    design: { model: string; reasoningEffort: string; roles: string[] };
    implementation: { model: string; roles: string[] };
  };
  guardrails: {
    requireSparseWorktrees: boolean;
    excludeRootSpecificationByDefault: boolean;
    forbidMutatingUserInPlaceCheckout: boolean;
    keepPullRequestsDraft: boolean;
    omitPrAssessmentBlock: boolean;
    maxChangedFilesPerCaseLayer: number;
    maxDiffLinesPerAtomicLayer: number;
    minNegativeVariantsPerOracle: number;
    maxBuilderRetries: number;
  };
};

export function loadFactoryConfig(factoryRoot: string = FACTORY_ROOT): FactoryConfig {
  return readJson<FactoryConfig>(path.join(factoryRoot, "config", "factory.config.json"));
}
