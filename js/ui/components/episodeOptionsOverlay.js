import { LayoutPreferences } from "../../data/local/layoutPreferences.js";
import { I18n } from "../../i18n/index.js";

const t = (key, params, fallback) => I18n.t(key, params, { fallback });

/** NuvioDialog options shared by every Android EpisodeOptionsOverlay: texts and artwork. */
export function episodeOptionsOverlay(episode, { title, watched }) {
  const { episodeOptionsOverlayStyle: style, blurUnwatchedEpisodes } = LayoutPreferences.get();
  const { season, episode: number } = episode;
  const label =
    season != null && number != null
      ? t("season_episode_format", [season, number], `S${season} E${number}`)
      : number != null
        ? `${t("episodes_episode", {}, "Episode")} ${number}`
        : t("episodes_dialog_subtitle", {}, "Episode actions");
  const options = {
    title,
    fullscreen: true,
    overlayStyle: style,
    overlayLabel: label,
    overlayTitle: title,
    overlayDescription: String(episode.overview || "").trim()
  };
  const url = String(episode.thumbnail || "").trim();
  if (style === "NONE" || !url) return options;
  // BLUR, or ARTWORK blurred only to hide unwatched spoilers.
  const blur = style === "BLUR" || Boolean(blurUnwatchedEpisodes && !watched);
  return {
    ...options,
    // Android upgrades only the artwork it shows sharp (upgradeTmdbImageUrl).
    backdropImageUrl: blur ? url : url.replace(/(\/t\/p\/)[^/]+\//i, "$1w1280/"),
    backdropImageBlur: blur
  };
}
