import assert from "node:assert/strict";
import test from "node:test";

const store = new Map();
globalThis.localStorage = {
  get length() {
    return store.size;
  },
  key: (index) => [...store.keys()][index] ?? null,
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key),
  clear: () => store.clear()
};

const { player_settings } = await import("./profileSettingsSyncFeature-player-settings.js");
const { layout_settings } = await import("./profileSettingsSyncFeature-layout-settings.js");
const { debrid_settings } = await import("./profileSettingsSyncFeature-debrid-settings.js");
const { PlayerSettingsStore } = await import("../../data/local/playerSettingsStore.js");
const { LayoutPreferences } = await import("../../data/local/layoutPreferences.js");
const { DebridSettingsStore } = await import("../../data/local/debridSettingsStore.js");

test("settings the TV shows sync under the Android TV keys", () => {
  store.clear();
  assert.equal(
    player_settings.import("1", {
      subtitle_strip_sdh: true,
      subtitle_font_id: "serif",
      subtitle_outline_width: 4,
      subtitle_background_radius: 12,
      subtitle_shadow_enabled: true,
      subtitle_shadow_opacity: 40,
      subtitle_shadow_size: 6,
      post_play_recommendations_enabled: false,
      post_play_movie_threshold_percent: 85,
      stream_auto_play_next_episode_fallback_enabled: false,
      preload_next_episode_sources: true,
      stream_auto_play_fallback_on_failure: true,
      stream_auto_play_fallback_max_sources: 99,
      stream_auto_play_fallback_startup_timeout_seconds: 20
    }),
    true
  );
  const player = player_settings.export("1");
  assert.equal(player.subtitle_strip_sdh, true);
  assert.equal(player.subtitle_font_id, "serif");
  assert.equal(player.subtitle_outline_width, 4);
  assert.equal(player.subtitle_background_radius, 12);
  assert.equal(player.subtitle_shadow_enabled, true);
  assert.equal(player.subtitle_shadow_opacity, 40);
  assert.equal(player.subtitle_shadow_size, 6);
  assert.equal(player.post_play_recommendations_enabled, false);
  assert.equal(player.post_play_movie_threshold_percent, 85);
  assert.equal(player.stream_auto_play_next_episode_fallback_enabled, false);
  assert.equal(player.preload_next_episode_sources, true);
  assert.equal(player.stream_auto_play_fallback_on_failure, true);
  assert.equal(player.stream_auto_play_fallback_max_sources, 10, "clamped to Android's 1-10");
  assert.equal(player.stream_auto_play_fallback_startup_timeout_seconds, 20);
  assert.equal("chapter_title_enabled" in player, false, "Android keeps it on the device");
  assert.equal(PlayerSettingsStore.get().subtitleStyle.shadowEnabled, true);

  layout_settings.import("1", {
    continue_watching_enabled: false,
    continue_watching_click_action: "DETAILS_FOR_UPCOMING",
    hide_calendar: true,
    calendar_view_mode: "AGENDA"
  });
  const layout = layout_settings.export("1");
  assert.equal(LayoutPreferences.get().continueWatchingEnabled, false);
  assert.equal(layout.continue_watching_click_action, "DETAILS_FOR_UPCOMING");
  assert.equal(layout.hide_calendar, true);
  assert.equal(layout.calendar_view_mode, "AGENDA");

  debrid_settings.import("1", { debrid_format_server_results: true });
  assert.equal(DebridSettingsStore.get().formatServerResults, true);
  assert.equal(debrid_settings.export("1").debrid_format_server_results, true);
});

test("the sidebar glass travels as Android writes it and never as NONE", () => {
  const glass = (raw) => {
    layout_settings.import("1", raw);
    const exported = layout_settings.export("1");
    assert.equal(
      layout_settings.project(exported).modern_sidebar_glass,
      layout_settings.project(raw).modern_sidebar_glass,
      "both sides compare equal"
    );
    return exported.modern_sidebar_glass;
  };
  assert.equal(
    glass({ modern_sidebar_blur_enabled: true, modern_sidebar_glass: "LIGHT" }),
    "LIGHT"
  );
  assert.equal(glass({ modern_sidebar_blur_enabled: true }), "DARK");
  assert.equal(
    glass({ modern_sidebar_blur_enabled: false, modern_sidebar_glass: "LIGHT" }),
    undefined
  );
});
