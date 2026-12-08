import { transformAsync } from "@babel/core";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const solidPlugin = {
  name: "opentui-solid-babel",
  setup(pluginBuild) {
    pluginBuild.onLoad({ filter: /\.(tsx|ts)$/ }, async (args) => {
      // Only run Babel on JSX/TSX files so Solid universal JSX transforms cleanly
      if (!args.path.endsWith(".tsx")) return undefined;

      const source = await fs.readFile(args.path, "utf8");
      const result = await transformAsync(source, {
        filename: args.path,
        presets: [
          ["@babel/preset-typescript", { isTSX: true, allExtensions: true }],
          ["babel-preset-solid", { moduleName: "@opentui/solid", generate: "universal" }],
        ],
      });

      if (!result?.code) {
        throw new Error(`Babel transform returned empty code for ${args.path}`);
      }

      return {
        contents: result.code,
        loader: "js",
      };
    });
  },
};

async function main() {
  await fs.mkdir(path.join(rootDir, "dist"), { recursive: true });

  await build({
    entryPoints: [path.join(rootDir, "src/tui.tsx")],
    outfile: path.join(rootDir, "dist/tui.js"),
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22",
    sourcemap: true,
    external: [
      "@opencode/*",
      "@opentui/*",
      "solid-js",
      "solid-js/*",
    ],
    plugins: [solidPlugin],
  });

  // Emit TypeScript declarations (dist/tui.d.ts)
  const tscBin = path.join(rootDir, "node_modules", ".bin", "tsc");
  execFileSync(tscBin, ["--emitDeclarationOnly"], {
    cwd: rootDir,
    stdio: "inherit",
  });

  console.log("Built dist/tui.js and type declarations.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
