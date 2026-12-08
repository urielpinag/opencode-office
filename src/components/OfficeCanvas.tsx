/** @jsxImportSource @opentui/solid */
import type { BoxRenderable, NativeImage } from "@opentui/core";
import { For, Index, Show } from "solid-js";
import { truncate } from "../office-store.js";
import type { OfficeRenderMode } from "../pixel/image-protocol.js";
import type { PlaceholderFrameState } from "../pixel/kitty-placeholder.js";
import { activityLabel } from "../state.js";
import type { OfficeFloor, PluginContext } from "../types.js";

export interface OfficeCanvasProps {
  ctx: PluginContext;
  title: string;
  selectedFloor: OfficeFloor | undefined;
  selectedAgentIdx: number;
  modalActive: boolean;
  modalImage: NativeImage | null;
  renderMode: OfficeRenderMode;
  placeholderFrame: PlaceholderFrameState | null;
  frameImage: NativeImage | null;
  canvasBoxHeight: number;
  onCanvasBoxRef: (el: BoxRenderable) => void;
  onCanvasSizeChange: (el: BoxRenderable) => void;
}

export function OfficeCanvas(props: OfficeCanvasProps) {
  const t = props.ctx.theme;

  return (
    <box
      flexDirection="column"
      flexGrow={1}
      flexShrink={1}
      flexBasis={0}
      minHeight={8}
      overflow="hidden"
      border={true}
      borderColor={t.border.base}
      backgroundColor={t.background.raised.base}
      paddingX={1}
      title={props.title}
      titleColor={t.text.base}
    >
      <Show
        when={props.selectedFloor}
        fallback={
          <box padding={2}>
            <text fg={t.text.muted}>
              Open or start a session in OpenCode to see your agents working here.
            </text>
          </box>
        }
      >
        {(floor) => {
          const firstPerm = () => floor().permissions[0];

          return (
            <box flexDirection="column" flexGrow={1} gap={0} overflow="hidden">
              <box
                ref={(el: BoxRenderable) => props.onCanvasBoxRef(el)}
                onSizeChange={function (this: BoxRenderable) {
                  props.onCanvasSizeChange(this);
                }}
                flexGrow={1}
                flexShrink={1}
                flexBasis={0}
                overflow="hidden"
                alignItems="center"
                justifyContent="center"
              >
                <Show
                  when={props.modalActive}
                  fallback={
                    <Show
                      when={
                        props.renderMode.kind === "kitty-tmux-placeholder"
                          ? props.placeholderFrame
                          : undefined
                      }
                      fallback={
                        <Show
                          when={props.frameImage}
                          fallback={
                            <text fg={t.text.muted}>
                              Unable to load office PNG assets.
                            </text>
                          }
                        >
                          {(img) => (
                            <image
                              source={img()}
                              fit="fit"
                              protocol={
                                props.renderMode.kind === "native-image"
                                  ? props.renderMode.protocol
                                  : "auto"
                              }
                              width="100%"
                              height="100%"
                            />
                          )}
                        </Show>
                      }
                    >
                      {(ph) => (
                        <box
                          flexDirection="column"
                          width={ph().cols}
                          height={Math.min(ph().rows, props.canvasBoxHeight)}
                          overflow="hidden"
                        >
                          <Index each={ph().lines.slice(0, props.canvasBoxHeight)}>
                            {(line) => (
                              <text fg={ph().fg} wrapMode="none">
                                {line()}
                              </text>
                            )}
                          </Index>
                        </box>
                      )}
                    </Show>
                  }
                >
                  <Show when={props.modalImage} fallback={<box width="100%" height="100%" />}>
                    {(img) => (
                      <image
                        source={img()}
                        fit="fit"
                        protocol="blocks"
                        width="100%"
                        height="100%"
                      />
                    )}
                  </Show>
                </Show>
              </box>

              {/* Fixed Agent Roster Strip */}
              <box
                flexDirection="row"
                flexWrap="wrap"
                flexShrink={0}
                gap={0}
                border={["top"]}
                borderColor={t.border.base}
                paddingTop={0}
              >
                <For each={floor().agents}>
                  {(agent, aIdx) => {
                    const isSel = () => aIdx() === props.selectedAgentIdx;
                    const runsTag = () =>
                      agent.invocations.length > 1
                        ? ` (${agent.invocations.length})`
                        : "";
                    return (
                      <box
                        flexDirection="row"
                        gap={0}
                        paddingRight={2}
                        backgroundColor={
                          isSel() ? t.background.raised.high : undefined
                        }
                      >
                        <text fg={agent.color}>{"● "}</text>
                        <text fg={isSel() ? t.text.base : t.text.muted}>
                          {isSel() ? <b>{agent.name}</b> : agent.name}
                        </text>
                        <text fg={t.text.faint}>{runsTag()}</text>
                        <text
                          fg={
                            agent.activity === "waiting_permission"
                              ? t.text.feedback.warning.base
                              : agent.activity === "idle"
                                ? t.text.faint
                                : t.text.feedback.success.base
                          }
                        >
                          {`: ${activityLabel(agent.activity)}`}
                        </text>
                      </box>
                    );
                  }}
                </For>
              </box>

              {/* Inline Permission Alert Box */}
              <Show when={firstPerm()}>
                {(perm) => (
                  <box
                    flexDirection="column"
                    flexShrink={0}
                    border={true}
                    borderColor={t.text.feedback.warning.base}
                    backgroundColor={t.background.raised.high}
                    paddingX={1}
                  >
                    <box flexDirection="row" gap={0}>
                      <text fg={t.text.feedback.warning.base}>
                        <b>{`+ PERMISSION REQUIRED (${perm().agentName})`}</b>
                      </text>
                      <Show when={floor().permissions.length > 1}>
                        <text fg={t.text.muted}>
                          {`  (+${floor().permissions.length - 1} more)`}
                        </text>
                      </Show>
                    </box>
                    <text fg={t.text.base}>
                      {truncate(perm().summary, 90)}
                    </text>
                    <text fg={t.text.muted}>
                      {"[a] Allow once   [A] Allow always   [r] Reject   [Enter] Go to session"}
                    </text>
                  </box>
                )}
              </Show>
            </box>
          );
        }}
      </Show>
    </box>
  );
}
