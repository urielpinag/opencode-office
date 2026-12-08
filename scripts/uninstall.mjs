import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoDir = path.resolve(__dirname, "..");

const dryRun = process.argv.includes("--dry-run");

function getCliConfigPath() {
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(xdg, "opencode", "cli.json");
}

function isTargetPlugin(entry, targetPath) {
  const spec = typeof entry === "string" ? entry : entry?.package;
  if (!spec || typeof spec !== "string") return false;
  if (spec === "opencode-office" || spec.startsWith("opencode-office@")) return true;
  return path.resolve(spec) === path.resolve(targetPath);
}

function main() {
  const cliConfigPath = getCliConfigPath();
  if (!fs.existsSync(cliConfigPath)) {
    console.log(`${cliConfigPath} does not exist; nothing to uninstall.`);
    return;
  }

  const config = JSON.parse(fs.readFileSync(cliConfigPath, "utf8"));
  const existing = Array.isArray(config.plugins) ? config.plugins : [];
  const filtered = existing.filter((entry) => !isTargetPlugin(entry, repoDir));

  if (filtered.length === existing.length) {
    console.log(`opencode-office was not registered in ${cliConfigPath}.`);
    return;
  }

  const updated = {
    ...config,
    plugins: filtered,
  };
  const formatted = JSON.stringify(updated, null, 2) + "\n";

  if (dryRun) {
    console.log(`[dry-run] Would update ${cliConfigPath} to:\n${formatted}`);
    return;
  }

  fs.writeFileSync(cliConfigPath, formatted, "utf8");
  console.log(`Uninstalled opencode-office from ${cliConfigPath}`);
}

main();
