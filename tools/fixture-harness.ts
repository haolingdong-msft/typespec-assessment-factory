import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export type MaterializedFixtureRepo = {
  repoPath: string;
  specRelativePath: string;
  baseSha: string;
  headSha: string;
};

function runGit(cwd: string, args: string[]): string {
  const res = spawnSync("git", ["--no-pager", ...args], {
    cwd,
    encoding: "utf8",
    windowsHide: true,
  });
  if (res.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed in ${cwd}:\n${res.stderr || res.stdout}`);
  }
  return res.stdout.trim();
}

function copyTree(srcDir: string, destDir: string): void {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyTree(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

/**
 * Materializes a self-contained mini-Git repository from `fixtureDir/base` and `fixtureDir/head`
 * under a temporary directory so `azure-typespec-assessment` can evaluate a real Git commit diff
 * without polluting `Azure/azure-rest-api-specs/specification/`.
 */
export function materializeFixtureGitRepo(options: {
  fixtureDir: string;
  outputRepoDir: string;
  specRelativePath?: string;
  workspacePackageFilesDir?: string;
}): MaterializedFixtureRepo {
  const fixtureDir = path.resolve(options.fixtureDir);
  const baseDir = path.join(fixtureDir, "base");
  const headDir = path.join(fixtureDir, "head");
  if (!fs.existsSync(baseDir) || !fs.existsSync(headDir)) {
    throw new Error(`Fixture ${fixtureDir} must contain both base/ and head/ directories.`);
  }

  const repoPath = path.resolve(options.outputRepoDir);
  const specRelativePath = (
    options.specRelativePath ?? "specification/widget/resource-manager/Microsoft.Widget/Widget"
  ).replaceAll("\\", "/");
  const targetSpecDir = path.join(repoPath, ...specRelativePath.split("/"));

  fs.rmSync(repoPath, { recursive: true, force: true });
  fs.mkdirSync(repoPath, { recursive: true });

  runGit(repoPath, ["init", "-b", "main"]);
  runGit(repoPath, ["config", "user.email", "assessment-eval@example.com"]);
  runGit(repoPath, ["config", "user.name", "Assessment Factory Eval"]);

  if (options.workspacePackageFilesDir) {
    for (const rootFile of ["package.json", "pnpm-workspace.yaml", "pnpm-lock.yaml"]) {
      const candidate = path.join(options.workspacePackageFilesDir, rootFile);
      if (fs.existsSync(candidate)) {
        fs.copyFileSync(candidate, path.join(repoPath, rootFile));
      }
    }
  }

  copyTree(baseDir, targetSpecDir);
  runGit(repoPath, ["add", "-A"]);
  runGit(repoPath, ["commit", "-m", "baseline"]);
  const baseSha = runGit(repoPath, ["rev-parse", "HEAD"]);

  fs.rmSync(targetSpecDir, { recursive: true, force: true });
  copyTree(headDir, targetSpecDir);
  runGit(repoPath, ["add", "-A"]);
  const diffCheck = spawnSync("git", ["--no-pager", "diff", "--cached", "--quiet"], {
    cwd: repoPath,
    windowsHide: true,
  });
  let headSha = baseSha;
  if (diffCheck.status !== 0) {
    runGit(repoPath, ["commit", "-m", "candidate-change"]);
    headSha = runGit(repoPath, ["rev-parse", "HEAD"]);
  }

  return { repoPath, specRelativePath, baseSha, headSha };
}
