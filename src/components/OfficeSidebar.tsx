/** @jsxImportSource @opentui/solid */
import type { ScrollBoxRenderable } from "@opentui/core";
import { For, Show } from "solid-js";
import { truncate } from "../office-store.js";
import { statusBadge } from "../state.js";
import type { OfficeBuilding, OfficeFloor, PluginContext } from "../types.js";

export interface OfficeSidebarProps {
  ctx: PluginContext;
  buildings: readonly OfficeBuilding[];
  selectedFloor: OfficeFloor | undefined;
  onScrollRef: (el: ScrollBoxRenderable) => void;
}

export function OfficeSidebar(props: OfficeSidebarProps) {
  const t = props.ctx.theme;

  return (
    <box
      flexDirection="column"
      width={28}
      flexShrink={0}
      overflow="hidden"
      border={true}
      borderColor={t.border.base}
      backgroundColor={t.background.raised.base}
      paddingX={1}
      title="Projects & Sessions"
      titleColor={t.text.base}
    >
      <scrollbox
        ref={(el: ScrollBoxRenderable) => props.onScrollRef(el)}
        flexGrow={1}
        scrollY={true}
      >
        <Show
          when={props.buildings.length > 0}
          fallback={<text fg={t.text.muted}>No active sessions.</text>}
        >
          <For each={props.buildings}>
            {(building) => (
              <box flexDirection="column" gap={0} paddingBottom={1}>
                <text fg={t.text.base}>
                  <b>{truncate(building.name, 23)}</b>
                </text>
                <For each={building.floors}>
                  {(floor) => {
                    const isSelected = () =>
                      props.selectedFloor?.rootSessionID === floor.rootSessionID;
                    const hasPerm = () =>
                      floor.permissions.length > 0 || floor.formsCount > 0;
                    const badge = () => statusBadge(floor);
                    const rowBg = () =>
                      isSelected() ? t.background.raised.high : undefined;
                    const rowFg = () => {
                      if (hasPerm()) return t.text.feedback.warning.base;
                      if (floor.status === "running") {
                        return t.text.feedback.success.base;
                      }
                      if (isSelected()) return t.text.base;
                      return t.text.muted;
                    };
                    const workingCount = () =>
                      floor.agents.filter((a) => a.activity !== "idle").length;

                    return (
                      <box
                        id={`floor-${floor.rootSessionID}`}
                        flexDirection="column"
                        backgroundColor={rowBg()}
                        paddingX={0}
                        paddingBottom={0}
                      >
                        <text fg={rowFg()}>
                          {`${isSelected() ? ">" : " "} ${truncate(floor.title, 18)} ${badge()}`}
                        </text>
                        <text fg={t.text.faint}>
                          {`   ${workingCount()}/${floor.agents.length} active · $${floor.cost.toFixed(3)}`}
                        </text>
                      </box>
                    );
                  }}
                </For>
              </box>
            )}
          </For>
        </Show>
      </scrollbox>
    </box>
  );
}
