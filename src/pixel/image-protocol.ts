import { execFileSync } from "node:child_process";
import type { ImageRenderProtocol, TerminalCapabilities } from "@opentui/core";
import type { PluginContext } from "../types.js";

export type OfficeRenderMode =
  | { kind: "kitty-tmux-placeholder" }
  | { kind: "native-image"; protocol: ImageRenderProtocol };

let cachedTmuxPassthrough: boolean | undefined;

export function parseImageProtocol(value: unknown): ImageRenderProtocol | undefined {
  return value === "kitty" || value === "sixel" || value === "blocks" ? value : undefined;
}

export function resetTmuxPassthroughCache(): void {
  cachedTmuxPassthrough = undefined;
}

export function detectTmuxPassthrough(): boolean {
  if (cachedTmuxPassthrough !== undefined) {
    return cachedTmuxPassthrough;
  }
  try {
    const out = execFileSync("tmux", ["show-option", "-gv", "allow-passthrough"], {
      encoding: "utf8",
      timeout: 250,
    }).trim();
    cachedTmuxPassthrough = out === "on" || out === "all";
  } catch {
    cachedTmuxPassthrough = false;
  }
  return cachedTmuxPassthrough;
}

export function selectOfficeRenderMode(input: {
  capabilities: TerminalCapabilities | null | undefined;
  env: Record<string, string | undefined>;
  optionProtocol?: unknown;
  tmuxPassthrough: boolean;
}): OfficeRenderMode {
  const parsedProtocol = parseImageProtocol(input.optionProtocol);
  if (parsedProtocol) {
    return { kind: "native-image", protocol: parsedProtocol };
  }

  if (input.capabilities?.image_protocol && input.capabilities.image_protocol !== "auto") {
    return { kind: "native-image", protocol: "auto" };
  }

  if (input.capabilities?.multiplexer === "tmux" || Boolean(input.env.TMUX)) {
    const kittyCapableOuter = Boolean(
      input.capabilities?.kitty_graphics ||
        input.env.KITTY_WINDOW_ID ||
        input.env.GHOSTTY_RESOURCES_DIR ||
        input.env.WEZTERM_PANE ||
        input.env.TERM_PROGRAM === "WezTerm" ||
        input.env.TERM_PROGRAM === "ghostty"
    );
    if (kittyCapableOuter && input.tmuxPassthrough) {
      return { kind: "kitty-tmux-placeholder" };
    }
    return { kind: "native-image", protocol: "auto" };
  }

  return { kind: "native-image", protocol: "auto" };
}

export function resolveOfficeRenderMode(ctx: PluginContext): OfficeRenderMode {
  const capabilities = ctx.renderer.capabilities;
  const inTmux = capabilities?.multiplexer === "tmux" || Boolean(process.env.TMUX);
  const tmuxPassthrough = inTmux ? detectTmuxPassthrough() : false;
  return selectOfficeRenderMode({
    capabilities,
    env: process.env,
    optionProtocol: ctx.options?.imageProtocol,
    tmuxPassthrough,
  });
}
