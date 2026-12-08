/** @jsxImportSource @opentui/solid */
import { Plugin } from "@opencode/plugin/tui";
import { OfficePage } from "./components/OfficePage.js";
import { OfficeSidebarSection } from "./components/OfficeSidebarSection.js";
import { getOfficeSettings } from "./office-settings.js";
import { getOfficeName } from "./office-store.js";
import { startOfficeSync } from "./office-sync.js";
import { parseFloorThemeArg } from "./pixel/asset-layout.js";
import type { PluginRoute } from "./types.js";

const OFFICE_ROUTE_NAME = "office";

export default Plugin.define({
  id: "opencode-office",
  setup(ctx) {
    let returnTo: PluginRoute | undefined;
    const officeName = getOfficeName(ctx);
    const settings = getOfficeSettings(ctx);
    const commandTitle =
      officeName === "Office" ? "Agent Office" : `${officeName} (Office)`;

    function openOfficeRoute() {
      const current = ctx.ui.router.current();
      if (current.type === "plugin" && current.name === OFFICE_ROUTE_NAME) {
        return;
      }
      returnTo = current;
      ctx.ui.router.navigate({
        type: "plugin",
        name: OFFICE_ROUTE_NAME,
      });
    }

    // 1. Register full-screen /office route (like /stats)
    const unregisterRoute = ctx.ui.router.register({
      name: OFFICE_ROUTE_NAME,
      render: () => <OfficePage ctx={ctx} returnTo={returnTo} />,
    });

    // 2. Register client-side /office slash command + command palette entry in global mode
    ctx.keymap.layer(() => ({
      mode: "global",
      priority: 10,
      enabled: () => true,
      commands: [
        {
          id: "office.open",
          title: commandTitle,
          description: "Watch sessions and agents working in a pixel-art office",
          group: "Navigation",
          bind: "<leader>o",
          palette: true,
          suggested: true,
          slash: {
            name: "office",
            arguments: true,
          },
          run: (rawInput) => {
            const arg = (rawInput ?? "").trim();
            if (arg.length === 0) {
              const current = ctx.ui.router.current();
              if (current.type === "plugin" && current.name === OFFICE_ROUTE_NAME) {
                ctx.ui.router.navigate(
                  returnTo && returnTo.type !== "plugin" ? returnTo : { type: "home" }
                );
                return;
              }
              openOfficeRoute();
              return;
            }

            const lower = arg.toLowerCase();
            if (
              lower === "theme" ||
              lower === "settings" ||
              lower === "env" ||
              lower === "ambiente" ||
              lower === "style"
            ) {
              void settings.openThemePicker();
              return;
            }

            const stripped = lower.replace(/^(theme|set)\s+/, "");
            const parsed = parseFloorThemeArg(stripped);
            if (parsed) {
              void settings.setTheme(parsed);
              openOfficeRoute();
              return;
            }

            ctx.ui.toast.show({
              title: "Agent Office",
              message: "Usage: /office [theme | startup-loft | executive-suite | cyber-ops]",
              variant: "info",
            });
          },
        },
        {
          id: "office.theme",
          title: "Office: Change Environment",
          description: "Choose the pixel-art office environment",
          group: "Navigation",
          palette: true,
          run: () => {
            void settings.openThemePicker();
          },
        },
      ],
      bindings: ["office.open", "office.theme"],
    }));

    // 3. Inject custom office summary block into the native sidebar (alongside Context / MCP)
    const unregisterSlot = ctx.ui.slot({
      append: "sidebar.content",
      render: (input) => (
        <OfficeSidebarSection ctx={ctx} sessionID={input.sessionID} />
      ),
    });

    // 4. Start cross-repo session/permission sync and warm up local metadata
    const stopSync = startOfficeSync(ctx);
    void ctx.data.project.sync().catch(() => {});
    void ctx.data.location.agent.sync().catch(() => {});

    return () => {
      stopSync();
      unregisterSlot();
      unregisterRoute();
    };
  },
});
