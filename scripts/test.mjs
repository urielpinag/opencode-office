import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

async function main() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "opencode-office-test-"));
  try {
    const testFiles = (await fs.readdir(path.join(rootDir, "test")))
      .filter((f) => f.endsWith(".test.ts"))
      .map((f) => path.join(rootDir, "test", f));

    await build({
      entryPoints: testFiles,
      outdir: tmpDir,
      bundle: true,
      format: "esm",
      platform: "node",
      target: "node22",
      outExtension: { ".js": ".mjs" },
    });

    const builtFiles = (await fs.readdir(tmpDir))
      .filter((f) => f.endsWith(".mjs"))
      .map((f) => path.join(tmpDir, f));

    execFileSync(process.execPath, ["--test", ...builtFiles], {
      cwd: rootDir,
      stdio: "inherit",
    });
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
