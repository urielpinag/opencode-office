import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoDir = path.resolve(__dirname, "..");

const argv = process.argv.slice(2);
const dryRun = argv.includes("--dry-run");
const noBuild = argv.includes("--no-build");

function parseNameArg(args) {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--name" && i + 1 < args.length) {
      return args[i + 1].trim();
    }
    if (arg.startsWith("--name=")) {
      return arg.slice("--name=".length).trim();
    }
  }
  return undefined;
}

function getCliConfigPath() {
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(xdg, "opencode", "cli.json");
}

function isSamePlugin(entry, targetPath) {
  const spec = typeof entry === "string" ? entry : entry?.package;
  if (!spec || typeof spec !== "string") return false;
  if (spec === "opencode-office") return true;
  return path.resolve(spec) === path.resolve(targetPath);
}

async function resolveOfficeName(existingEntry) {
  const flagName = parseNameArg(argv);
  if (flagName) return flagName;

  const existingName =
    typeof existingEntry === "object" &&
    existingEntry !== null &&
    typeof existingEntry.options?.name === "string" &&
    existingEntry.options.name.trim().length > 0
      ? existingEntry.options.name.trim()
      : "Office";

  if (process.stdin.isTTY && process.stdout.isTTY) {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    try {
      const answer = await rl.question(
        `Office / company name (default: "${existingName}"): `
      );
      const trimmed = answer.trim();
      return trimmed.length > 0 ? trimmed : existingName;
    } finally {
      rl.close();
    }
  }

  return existingName;
}

async function main() {
  const distEntry = path.join(repoDir, "dist", "tui.js");
  if (!noBuild && !fs.existsSync(distEntry)) {
    if (dryRun) {
      console.log(
        "[dry-run] dist/tui.js does not exist yet; a normal run would build it first."
      );
    } else {
      execFileSync(process.execPath, [path.join(repoDir, "scripts", "build.mjs")], {
        cwd: repoDir,
        stdio: "inherit",
      });
    }
  }

  const cliConfigPath = getCliConfigPath();
  let config = {
    $schema: "https://opencode.ai/v2/cli.json",
    plugins: [],
  };

  if (fs.existsSync(cliConfigPath)) {
    const raw = fs.readFileSync(cliConfigPath, "utf8");
    config = JSON.parse(raw);
  }

  const existing = Array.isArray(config.plugins) ? config.plugins : [];
  const existingIdx = existing.findIndex((entry) => isSamePlugin(entry, repoDir));
  const existingEntry = existingIdx >= 0 ? existing[existingIdx] : undefined;

  const officeName = await resolveOfficeName(existingEntry);

  const pluginEntry = {
    package: repoDir,
    options: {
      ...(typeof existingEntry === "object" && existingEntry !== null
        ? existingEntry.options
        : {}),
      name: officeName,
    },
  };

  const nextPlugins = [...existing];
  if (existingIdx >= 0) {
    nextPlugins[existingIdx] = pluginEntry;
  } else {
    nextPlugins.push(pluginEntry);
  }

  const updated = {
    ...config,
    $schema: config.$schema ?? "https://opencode.ai/v2/cli.json",
    plugins: nextPlugins,
  };

  const formatted = JSON.stringify(updated, null, 2) + "\n";

  if (dryRun) {
    console.log(`[dry-run] Would update ${cliConfigPath} with:\n${formatted}`);
    return;
  }

  fs.mkdirSync(path.dirname(cliConfigPath), { recursive: true });
  fs.writeFileSync(cliConfigPath, formatted, "utf8");
  console.log(`Installed opencode-office ("${officeName}") in ${cliConfigPath}`);
  console.log("Restart opencode2 and run /office to open your office.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
