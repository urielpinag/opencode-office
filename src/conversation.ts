import type { SessionMessageInfo } from "@opencode/client";

export interface ConversationEntry {
  id: string;
  kind: "user" | "assistant" | "tool" | "error" | "meta";
  prefix: string;
  text: string;
}

function cleanLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function wrapSegment(prefix: string, body: string, maxWidth: number): string[] {
  const normalized = cleanLine(body);
  if (!normalized) return [];
  const available = Math.max(20, maxWidth - prefix.length);
  const words = normalized.split(" ");
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    if (current.length === 0) {
      current = word.slice(0, available);
      continue;
    }
    if (current.length + 1 + word.length <= available) {
      current += " " + word;
    } else {
      lines.push(current);
      current = word.slice(0, available);
    }
  }
  if (current.length > 0) lines.push(current);
  return lines;
}

const NOISY_DELEGATION_TOOLS = new Set(["subagent", "task"]);

function extractToolDetail(state: {
  title?: unknown;
  input?: unknown;
  metadata?: unknown;
}): string | undefined {
  if (typeof state.title === "string" && state.title.trim().length > 0) {
    return cleanLine(state.title);
  }
  if (state.metadata && typeof state.metadata === "object") {
    const metaTitle = (state.metadata as Record<string, unknown>).title;
    if (typeof metaTitle === "string" && metaTitle.trim().length > 0) {
      return cleanLine(metaTitle);
    }
  }
  if (state.input && typeof state.input === "object") {
    const inp = state.input as Record<string, unknown>;
    for (const key of ["filePath", "path", "command", "pattern", "query", "url", "description"]) {
      const val = inp[key];
      if (typeof val === "string" && val.trim().length > 0) {
        return cleanLine(val);
      }
    }
  }
  return undefined;
}

/**
 * Extracts a concise, scrollable timeline of user prompts, assistant replies,
 * tool calls, and errors from OpenCode SessionMessageInfo[].
 */
export function formatConversationLines(
  messages: readonly SessionMessageInfo[],
  maxWidth = 84
): ConversationEntry[] {
  const entries: ConversationEntry[] = [];

  for (const msg of messages) {
    if (msg.type === "user") {
      const wrapped = wrapSegment("> ", msg.text, maxWidth);
      wrapped.forEach((line, idx) => {
        entries.push({
          id: `${msg.id}:u:${idx}`,
          kind: "user",
          prefix: idx === 0 ? "> " : "  ",
          text: line,
        });
      });
      continue;
    }

    if (msg.type === "assistant") {
      for (let pIdx = 0; pIdx < msg.content.length; pIdx++) {
        const part = msg.content[pIdx];
        if (part.type === "text" && part.text.trim().length > 0) {
          const agentPrefix = `${msg.agent}> `;
          const wrapped = wrapSegment(agentPrefix, part.text, maxWidth);
          wrapped.forEach((line, idx) => {
            entries.push({
              id: `${msg.id}:t:${pIdx}:${idx}`,
              kind: "assistant",
              prefix: idx === 0 ? agentPrefix : "  ",
              text: line,
            });
          });
        } else if (part.type === "tool") {
          if (NOISY_DELEGATION_TOOLS.has(part.name.toLowerCase())) continue;
          const st = part.state.status;
          const icon =
            st === "running" || st === "streaming"
              ? "▸"
              : st === "error"
                ? "✗"
                : "✓";
          const title = extractToolDetail(part.state as Record<string, unknown>);
          const detail = title ? ` — ${title}` : "";
          entries.push({
            id: `${msg.id}:tool:${pIdx}`,
            kind: st === "error" ? "error" : "tool",
            prefix: `  ${icon} `,
            text: `${part.name}${detail}`.slice(0, Math.max(20, maxWidth - 4)),
          });
        }
      }
      if (msg.error) {
        entries.push({
          id: `${msg.id}:err`,
          kind: "error",
          prefix: "  ! ",
          text: cleanLine(msg.error.message ?? "Assistant error"),
        });
      }
      continue;
    }

    if (msg.type === "shell") {
      entries.push({
        id: `${msg.id}:sh`,
        kind: "meta",
        prefix: "  $ ",
        text: cleanLine(msg.command),
      });
    }
  }

  return entries;
}

export type ConversationBlock =
  | { id: string; kind: "user"; text: string }
  | { id: string; kind: "assistant-header"; agent: string; streaming: boolean }
  | { id: string; kind: "markdown"; markdown: string; streaming: boolean }
  | {
      id: string;
      kind: "tool";
      icon: "▸" | "✗" | "✓";
      name: string;
      title?: string;
      status: string;
    }
  | { id: string; kind: "error"; text: string }
  | { id: string; kind: "shell"; command: string; status: string; output?: string };

/**
 * Extracts structured blocks preserving raw Markdown for rich <markdown> rendering.
 */
export function extractConversationBlocks(
  messages: readonly SessionMessageInfo[]
): ConversationBlock[] {
  const blocks: ConversationBlock[] = [];

  for (const msg of messages) {
    if (msg.type === "user") {
      const text = msg.text.trim();
      if (text.length > 0) {
        blocks.push({ id: `${msg.id}:u`, kind: "user", text });
      }
      continue;
    }

    if (msg.type === "assistant") {
      const streaming = !msg.time.completed;
      const hasRenderablePart =
        msg.content.some(
          (part) =>
            (part.type === "text" && part.text.trim().length > 0) ||
            (part.type === "tool" && !NOISY_DELEGATION_TOOLS.has(part.name.toLowerCase()))
        ) || Boolean(msg.error);

      if (!hasRenderablePart) continue;

      blocks.push({
        id: `${msg.id}:hdr`,
        kind: "assistant-header",
        agent: String(msg.agent),
        streaming,
      });

      for (let pIdx = 0; pIdx < msg.content.length; pIdx++) {
        const part = msg.content[pIdx];
        if (part.type === "text") {
          const md = part.text.trim();
          if (md.length > 0) {
            blocks.push({
              id: `${msg.id}:md:${pIdx}`,
              kind: "markdown",
              markdown: md,
              streaming,
            });
          }
        } else if (part.type === "tool") {
          if (NOISY_DELEGATION_TOOLS.has(part.name.toLowerCase())) continue;
          const st = part.state.status;
          const icon =
            st === "running" || st === "streaming"
              ? "▸"
              : st === "error"
                ? "✗"
                : "✓";
          const title = extractToolDetail(part.state as Record<string, unknown>);
          blocks.push({
            id: `${msg.id}:tool:${pIdx}`,
            kind: "tool",
            icon,
            name: part.name,
            title,
            status: st,
          });
        }
      }

      if (msg.error) {
        blocks.push({
          id: `${msg.id}:err`,
          kind: "error",
          text: cleanLine(msg.error.message ?? "Assistant error"),
        });
      }
      continue;
    }

    if (msg.type === "shell") {
      const rawOutput = msg.output?.output?.trim();
      blocks.push({
        id: `${msg.id}:sh`,
        kind: "shell",
        command: cleanLine(msg.command),
        status: msg.status,
        output: rawOutput && rawOutput.length > 0 ? rawOutput.slice(0, 300) : undefined,
      });
    }
  }

  return blocks;
}
