import assert from "node:assert/strict";
import test from "node:test";
import type { SessionMessageInfo } from "@opencode/client";
import { extractConversationBlocks, formatConversationLines } from "../src/conversation.js";

test("formatConversationLines formats user prompts, assistant text, and tool calls", () => {
  const messages: SessionMessageInfo[] = [
    {
      id: "m1" as SessionMessageInfo["id"],
      type: "user",
      text: "Check the auth middleware",
      time: { created: 1000 },
    },
    {
      id: "m2" as SessionMessageInfo["id"],
      type: "assistant",
      agent: "analyst" as never,
      model: { providerID: "p", modelID: "m" } as never,
      time: { created: 2000 },
      content: [
        {
          type: "tool",
          id: "t1",
          name: "read",
          state: { status: "completed", title: "src/auth.ts" } as never,
          time: { created: 2000 },
        },
        {
          type: "text",
          text: "Found a missing token check.",
        },
      ],
    },
  ];

  const lines = formatConversationLines(messages, 80);
  assert.equal(lines.length, 3);
  assert.equal(lines[0].kind, "user");
  assert.equal(lines[0].prefix, "> ");
  assert.equal(lines[0].text, "Check the auth middleware");

  assert.equal(lines[1].kind, "tool");
  assert.match(lines[1].prefix, /✓/);
  assert.match(lines[1].text, /read — src\/auth\.ts/);

  assert.equal(lines[2].kind, "assistant");
  assert.equal(lines[2].prefix, "analyst> ");
  assert.equal(lines[2].text, "Found a missing token check.");
});

test("formatConversationLines uses 2-space hanging indent for wrapped continuation lines", () => {
  const messages: SessionMessageInfo[] = [
    {
      id: "m3" as SessionMessageInfo["id"],
      type: "assistant",
      agent: "orchestrator" as never,
      model: { providerID: "p", modelID: "m" } as never,
      time: { created: 3000 },
      content: [
        {
          type: "text",
          text: "First part of a long message that definitely needs wrapping onto a second line.",
        },
      ],
    },
  ];

  const lines = formatConversationLines(messages, 45);
  assert.ok(lines.length >= 2);
  assert.equal(lines[0].prefix, "orchestrator> ");
  assert.equal(lines[1].prefix, "  ");
});

test("extractConversationBlocks preserves raw Markdown, filters noisy subagent calls, and extracts input details", () => {
  const mdText = "# Heading\n\n- item 1\n- item 2\n\n```ts\nconst x = 1;\n```";
  const messages: SessionMessageInfo[] = [
    {
      id: "u1" as SessionMessageInfo["id"],
      type: "user",
      text: "line 1\nline 2",
      time: { created: 1000 },
    },
    {
      id: "a1" as SessionMessageInfo["id"],
      type: "assistant",
      agent: "implementer" as never,
      model: { providerID: "p", modelID: "m" } as never,
      time: { created: 2000, completed: 2500 },
      content: [
        {
          type: "tool",
          id: "t0",
          name: "subagent",
          state: { status: "completed", input: { agent: "analyst" } } as never,
          time: { created: 2050 },
        },
        {
          type: "tool",
          id: "t1",
          name: "edit",
          state: { status: "completed", input: { filePath: "src/app.ts" } } as never,
          time: { created: 2100 },
        },
        {
          type: "text",
          text: mdText,
        },
      ],
      error: { message: "Warning note" } as never,
    },
    {
      id: "s1" as SessionMessageInfo["id"],
      type: "shell",
      shellID: "sh1" as never,
      command: "npm test",
      status: "exited",
      output: { output: "ok 9/9", cursor: 6, size: 6, truncated: false },
      time: { created: 3000 },
    },
  ];

  const blocks = extractConversationBlocks(messages);
  assert.deepEqual(
    blocks.map((b) => b.kind),
    ["user", "assistant-header", "tool", "markdown", "error", "shell"]
  );
  assert.equal(blocks[0].kind === "user" && blocks[0].text, "line 1\nline 2");
  assert.equal(
    blocks[1].kind === "assistant-header" && blocks[1].agent,
    "implementer"
  );
  assert.equal(
    blocks[1].kind === "assistant-header" && blocks[1].streaming,
    false
  );
  assert.equal(blocks[2].kind === "tool" && blocks[2].title, "src/app.ts");
  assert.equal(blocks[3].kind === "markdown" && blocks[3].markdown, mdText);
  assert.equal(blocks[4].kind === "error" && blocks[4].text, "Warning note");
  assert.equal(blocks[5].kind === "shell" && blocks[5].output, "ok 9/9");
});
