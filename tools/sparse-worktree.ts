import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export type SparseWorktreeOptions = {
  repoRoot: string;
  worktreePath: string;
  branchName: string;
  startPoint: string;
  extraSpecSubpaths?: string[];
};

function runGit(cwd: string, args: string[]): string {
  const result = spawnSync("git", ["--no-pager", ...args], {
    cwd,
    encoding: "utf8",
    windowsHide: true,
  });
  if (result.status !== 0) {
    throw new Error(
      `git ${args.join(" ")} failed in ${cwd} (exit ${result.status}):\n${result.stderr || result.stdout}`,
    );
  }
  return result.stdout.trim();
}

export function buildNonConeSparsePatterns(extraSpecSubpaths: string[] = []): string[] {
  const patterns = ["/*", "!/specification/"];
  for (const raw of extraSpecSubpaths) {
    const normalized = raw.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
    if (!normalized.startsWith("specification/") || normalized === "specification") {
      throw new Error(
        `Invalid specification subpath '${raw}': must be a specific subdirectory under specification/.`,
      );
    }
    patterns.push(`/${normalized}/`);
  }
  return patterns;
}

export function createSparseWorktree(options: SparseWorktreeOptions): {
  worktreePath: string;
  branchName: string;
  headSha: string;
  sparsePatterns: string[];
} {
  const repoRoot = path.resolve(options.repoRoot);
  const worktreePath = path.resolve(options.worktreePath);
  if (worktreePath === repoRoot) {
    throw new Error("Refusing to operate directly on the user's primary in-place checkout.");
  }
  if (fs.existsSync(worktreePath)) {
    throw new Error(`Worktree path already exists: ${worktreePath}`);
  }

  fs.mkdirSync(path.dirname(worktreePath), { recursive: true });
  const patterns = buildNonConeSparsePatterns(options.extraSpecSubpaths);

  const branchCheck = spawnSync(
    "git",
    ["--no-pager", "show-ref", "--verify", "--quiet", `refs/heads/${options.branchName}`],
    { cwd: repoRoot, windowsHide: true },
  );
  const addArgs =
    branchCheck.status === 0
      ? ["worktree", "add", "--no-checkout", worktreePath, options.branchName]
      : [
          "worktree",
          "add",
          "--no-checkout",
          "-b",
          options.branchName,
          worktreePath,
          options.startPoint,
        ];

  runGit(repoRoot, addArgs);

  try {
    runGit(worktreePath, ["sparse-checkout", "init", "--no-cone"]);
    const setProcess = spawnSync(
      "git",
      ["--no-pager", "sparse-checkout", "set", "--no-cone", "--stdin"],
      {
        cwd: worktreePath,
        input: `${patterns.join("\n")}\n`,
        encoding: "utf8",
        windowsHide: true,
      },
    );
    if (setProcess.status !== 0) {
      throw new Error(`git sparse-checkout set failed: ${setProcess.stderr}`);
    }
    runGit(worktreePath, ["checkout"]);
    verifySparseWorktree(worktreePath, options.extraSpecSubpaths);
    const headSha = runGit(worktreePath, ["rev-parse", "HEAD"]);
    return {
      worktreePath,
      branchName: options.branchName,
      headSha,
      sparsePatterns: patterns,
    };
  } catch (error) {
    removeSparseWorktree(repoRoot, worktreePath);
    throw error;
  }
}

export function verifySparseWorktree(
  worktreePath: string,
  allowedSpecSubpaths: string[] = [],
): void {
  const sparseEnabled = runGit(worktreePath, ["config", "--bool", "core.sparseCheckout"]);
  if (sparseEnabled !== "true") {
    throw new Error(`Invariant violation: worktree ${worktreePath} does not have sparseCheckout enabled.`);
  }
  const specRoot = path.join(worktreePath, "specification");
  if (allowedSpecSubpaths.length === 0 && fs.existsSync(specRoot)) {
    const entries = fs.readdirSync(specRoot);
    if (entries.length > 0) {
      throw new Error(
        `Invariant violation: /specification/ must be excluded in sparse worktree ${worktreePath}, found ${entries.length} entries.`,
      );
    }
  }
  for (const requiredRootFile of ["package.json", "pnpm-workspace.yaml", "pnpm-lock.yaml"]) {
    if (!fs.existsSync(path.join(worktreePath, requiredRootFile))) {
      throw new Error(
        `Invariant violation: sparse worktree ${worktreePath} is missing workspace file ${requiredRootFile}.`,
      );
    }
  }
}

export function removeSparseWorktree(repoRoot: string, worktreePath: string): void {
  spawnSync("git", ["--no-pager", "worktree", "remove", "--force", path.resolve(worktreePath)], {
    cwd: path.resolve(repoRoot),
    encoding: "utf8",
    windowsHide: true,
  });
}
