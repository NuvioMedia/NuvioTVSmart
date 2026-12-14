import { localizedGenreLabel } from "../../../i18n/genreLabels.js";
import { escapeHtml } from "./homeUtils.js";

const YEAR_RANGE = /\b((?:19|20)\d{2})\s*[-–]\s*((?:19|20)\d{2})?/;
const YEAR = /\b(?:19|20)\d{2}\b/;

function releaseYearText(releaseInfo) {
  const text = String(releaseInfo || "").trim();
  const range = text.match(YEAR_RANGE);
  if (range) {
    return range[2] ? `${range[1]}–${range[2]}` : range[1];
  }
  return text.match(YEAR)?.[0] || "";
}

function imdbText(item) {
  const value = Number(item?.imdbRating ?? item?.imdb_rating ?? "");
  return Number.isFinite(value) && value > 0 ? value.toFixed(1) : "";
}

/**
 * Android ContentCard's label for an expanded poster: type, genre, seasons, year (range) and IMDb in
 * one line, the age rating as an outlined badge, then a two-line description.
 */
export function buildClassicExpandedPosterCopy(item = {}, { showImdbRatings = true } = {}) {
  const type = String(item?.apiType || item?.type || "").trim();
  const isSeries = ["series", "tv"].includes(type.toLowerCase());
  const seasonCount = Number(item?.seasonCount);
  const tokens = [
    type ? type.charAt(0).toUpperCase() + type.slice(1) : "",
    Array.isArray(item?.genres) && item.genres[0] ? localizedGenreLabel(item.genres[0]) : "",
    isSeries && Number.isFinite(seasonCount) && seasonCount > 0
      ? `${seasonCount} ${seasonCount === 1 ? "season" : "seasons"}`
      : "",
    releaseYearText(item?.releaseInfo),
    showImdbRatings ? imdbText(item) : ""
  ].filter(Boolean);
  const ageRating = String(item?.ageRating || item?.age_rating || "").trim();
  const description = String(item?.description || "").trim();
  return {
    tokens,
    ageRating,
    description,
    markup: `
      <div class="home-poster-expanded-copy">
        <div class="home-poster-expanded-meta">
          ${tokens.length ? `<span class="home-poster-expanded-meta-text">${escapeHtml(tokens.join("  •  "))}</span>` : ""}
          ${ageRating ? `${tokens.length ? '<span class="home-poster-expanded-meta-dot">  •  </span>' : ""}<span class="home-poster-expanded-age">${escapeHtml(ageRating)}</span>` : ""}
        </div>
        ${description ? `<p class="home-poster-expanded-description" dir="auto">${escapeHtml(description)}</p>` : ""}
      </div>
    `
  };
}
