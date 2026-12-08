/** @jsxImportSource @opentui/solid */
import type { ScrollBoxRenderable, SyntaxStyle } from "@opentui/core";
import { For, Show } from "solid-js";
import type { ConversationBlock } from "../conversation.js";
import type { PluginContext } from "../types.js";

export interface OfficeChatPanelProps {
  ctx: PluginContext;
  title: string;
  blocks: readonly ConversationBlock[];
  syntaxStyle: SyntaxStyle | undefined;
  hasInvocation: boolean;
  prompting: boolean;
  promptText: string;
  promptTargetLabel: string;
  promptPlaceholder: string;
  onPromptInput: (value: string) => void;
  onPromptSubmit: (value: string) => void;
  onScrollRef: (el: ScrollBoxRenderable | undefined) => void;
}

export function OfficeChatPanel(props: OfficeChatPanelProps) {
  const t = props.ctx.theme;

  return (
    <box
      flexDirection="column"
      flexGrow={1}
      flexShrink={1}
      flexBasis={0}
      minHeight={6}
      overflow="hidden"
      border={true}
      borderColor={props.prompting ? t.text.feedback.info.base : t.border.base}
      backgroundColor={t.background.raised.base}
      paddingX={1}
      title={props.title}
      titleColor={t.text.base}
    >
      <scrollbox
        ref={(el) => props.onScrollRef(el)}
        flexGrow={1}
        scrollY={true}
        stickyScroll={true}
        stickyStart="bottom"
      >
        <Show
          when={props.blocks.length > 0}
          fallback={
            <text fg={t.text.faint}>
              {props.hasInvocation
                ? "No messages yet in this invocation."
                : "Agent has not been invoked in this session yet. Press i to prompt."}
            </text>
          }
        >
          <For each={props.blocks}>
            {(block) => {
              if (block.kind === "user") {
                return (
                  <box
                    flexDirection="column"
                    border={["left"]}
                    borderColor={t.text.feedback.info.base}
                    backgroundColor={t.background.base}
                    paddingX={1}
                    marginBottom={1}
                  >
                    <text fg={t.text.base}>{block.text}</text>
                  </box>
                );
              }

              if (block.kind === "assistant-header") {
                return (
                  <box flexDirection="row" gap={1}>
                    <text fg={t.text.base}>
                      <b>{block.agent}</b>
                    </text>
                    <Show when={block.streaming}>
                      <text fg={t.text.feedback.success.base}>{"*"}</text>
                    </Show>
                  </box>
                );
              }

              if (block.kind === "markdown") {
                return (
                  <Show
                    when={props.syntaxStyle}
                    fallback={
                      <box marginBottom={1}>
                        <text fg={t.text.base}>{block.markdown}</text>
                      </box>
                    }
                  >
                    {(style) => (
                      <box marginBottom={1}>
                        <markdown
                          content={block.markdown}
                          syntaxStyle={style()}
                          fg={t.text.base}
                          conceal={true}
                          concealCode={false}
                          streaming={block.streaming}
                          tableOptions={{
                            style: "grid",
                            borderColor: t.border.base,
                          }}
                        />
                      </box>
                    )}
                  </Show>
                );
              }

              if (block.kind === "tool") {
                const toolColor =
                  block.status === "error"
                    ? t.text.feedback.error.base
                    : block.status === "running" || block.status === "streaming"
                      ? t.text.feedback.success.base
                      : t.text.muted;
                return (
                  <box flexDirection="row" paddingLeft={1}>
                    <text fg={toolColor}>
                      {`${block.icon} ${block.name}${block.title ? ` — ${block.title}` : ""}`}
                    </text>
                  </box>
                );
              }

              if (block.kind === "error") {
                return (
                  <box
                    border={["left"]}
                    borderColor={t.text.feedback.error.base}
                    paddingX={1}
                    marginBottom={1}
                  >
                    <text fg={t.text.feedback.error.base}>{block.text}</text>
                  </box>
                );
              }

              return (
                <box flexDirection="column" paddingLeft={1} marginBottom={1}>
                  <text fg={t.text.muted}>{`$ ${block.command}`}</text>
                  <Show when={block.output}>
                    <text fg={t.text.faint}>{block.output}</text>
                  </Show>
                </box>
              );
            }}
          </For>
        </Show>
      </scrollbox>

      {/* Inline Prompt Bar */}
      <box
        flexDirection="row"
        flexShrink={0}
        gap={1}
        border={["top"]}
        borderColor={t.border.base}
        paddingTop={0}
      >
        <Show
          when={props.prompting}
          fallback={
            <text fg={t.text.faint}>
              {`[i] prompt ${props.promptTargetLabel} · [I] root · [h/l] agents · [[]/[]] runs · [Ctrl+d/u] scroll · [G] bottom · [c] hide`}
            </text>
          }
        >
          <text fg={t.text.feedback.info.base}>
            <b>{"> "}</b>
          </text>
          <input
            focused={true}
            flexGrow={1}
            value={props.promptText}
            placeholder={props.promptPlaceholder}
            onInput={props.onPromptInput}
            onSubmit={props.onPromptSubmit}
          />
        </Show>
      </box>
    </box>
  );
}
