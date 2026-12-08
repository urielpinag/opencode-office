/** @jsxImportSource @opentui/solid */
import { ErrorBoundary, For, Show, createMemo } from "solid-js";
import { createOfficeBuildingsMemo, getOfficeName, truncate } from "../office-store.js";
import { statusBadge } from "../state.js";
import type { PluginContext } from "../types.js";

export interface OfficeSidebarSectionProps {
  ctx: PluginContext;
  sessionID: string;
}

const MAX_BUILDINGS = 4;
const MAX_SESSIONS_PER_BUILDING = 4;

/**
 * Compact HQ section injected into OpenCode's native right-hand sidebar
 * alongside Context, MCP, LSP, and Todo sections.
 */
export function OfficeSidebarSection(props: OfficeSidebarSectionProps) {
  const buildings = createOfficeBuildingsMemo(props.ctx);
  const officeName = getOfficeName(props.ctx);
  const visibleBuildings = createMemo(() => buildings().slice(0, MAX_BUILDINGS));
  const extraBuildingsCount = createMemo(() =>
    Math.max(0, buildings().length - MAX_BUILDINGS)
  );
  const t = props.ctx.theme;

  return (
    <ErrorBoundary fallback={() => null}>
      <box flexDirection="column" gap={0} paddingTop={1}>
        <text fg={t.text.base}>
          <b>{officeName}</b>
        </text>

        <Show
          when={visibleBuildings().length > 0}
          fallback={<text fg={t.text.faint}>No active sessions</text>}
        >
          <For each={visibleBuildings()}>
            {(building) => {
              const visibleSessions = () =>
                building.floors.slice(0, MAX_SESSIONS_PER_BUILDING);
              const extraSessions = () =>
                Math.max(0, building.floors.length - MAX_SESSIONS_PER_BUILDING);

              return (
                <box flexDirection="column" gap={0}>
                  <text fg={t.text.muted}>{truncate(building.name, 26)}</text>
                  <For each={visibleSessions()}>
                    {(floor) => {
                      const isCurrent = () =>
                        floor.rootSessionID ===
                        props.ctx.data.session.root(props.sessionID);
                      const badge = () => statusBadge(floor);
                      const fgColor = () => {
                        if (floor.permissions.length > 0 || floor.formsCount > 0) {
                          return t.text.feedback.warning.base;
                        }
                        if (floor.status === "running") {
                          return t.text.feedback.success.base;
                        }
                        if (isCurrent()) return t.text.base;
                        return t.text.faint;
                      };

                      return (
                        <text fg={fgColor()}>
                          {`  ${truncate(floor.title, 20)} ${badge()}`}
                        </text>
                      );
                    }}
                  </For>
                  <Show when={extraSessions() > 0}>
                    <text fg={t.text.faint}>{`  +${extraSessions()} more`}</text>
                  </Show>
                </box>
              );
            }}
          </For>
          <Show when={extraBuildingsCount() > 0}>
            <text fg={t.text.faint}>
              {`+${extraBuildingsCount()} more ${extraBuildingsCount() === 1 ? "project" : "projects"}`}
            </text>
          </Show>
        </Show>
      </box>
    </ErrorBoundary>
  );
}
