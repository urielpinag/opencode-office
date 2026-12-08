import { createSignal } from "solid-js";
import {
  DEFAULT_FLOOR_THEME,
  FLOOR_ASSETS,
  getFloorAssetById,
  parseFloorThemeArg,
  type FloorAssetId,
} from "./pixel/asset-layout.js";
import type { PluginContext } from "./types.js";

export interface OfficeSettingsApi {
  themeId(): FloorAssetId;
  pickerOpen(): boolean;
  setTheme(id: FloorAssetId): Promise<void>;
  openThemePicker(): Promise<void>;
}

const settingsCache = new WeakMap<PluginContext, OfficeSettingsApi>();

export function getOfficeSettings(ctx: PluginContext): OfficeSettingsApi {
  const existing = settingsCache.get(ctx);
  if (existing) return existing;

  const optionTheme =
    typeof ctx.options?.theme === "string"
      ? parseFloorThemeArg(ctx.options.theme)
      : undefined;
  const initialTheme: FloorAssetId = optionTheme ?? DEFAULT_FLOOR_THEME;

  const [store, mutate] = ctx.storage.store<{ theme: FloorAssetId }>(
    "office-settings",
    { initial: { theme: initialTheme } }
  );
  const [pickerOpen, setPickerOpen] = createSignal(false);

  const api: OfficeSettingsApi = {
    themeId: () => getFloorAssetById(store.theme).id,
    pickerOpen,
    setTheme: async (id: FloorAssetId) => {
      const info = getFloorAssetById(id);
      await mutate((draft) => {
        draft.theme = info.id;
      });
      ctx.ui.toast.show({
        title: "Agent Office",
        message: `Environment set to ${info.label}`,
        variant: "success",
      });
    },
    openThemePicker: async () => {
      if (pickerOpen()) return;
      const current = getFloorAssetById(store.theme).id;
      setPickerOpen(true);
      let picked: FloorAssetId | undefined;
      try {
        picked = await ctx.ui.dialog.select<FloorAssetId>({
          title: "Office Environment",
          placeholder: "Choose a pixel-art office environment...",
          current,
          options: FLOOR_ASSETS.map((floor) => ({
            title: floor.label,
            value: floor.id,
            description: floor.description,
            category: "Environments",
          })),
        });
      } finally {
        setPickerOpen(false);
      }
      if (picked) {
        await api.setTheme(picked);
      }
    },
  };

  settingsCache.set(ctx, api);
  return api;
}
