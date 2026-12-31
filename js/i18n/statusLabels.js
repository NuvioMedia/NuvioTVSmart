import { I18n } from "./index.js";

const STATUS_KEYS = Object.freeze({
  ended: "ended",
  continuing: "continuing",
  "returning series": "continuing",
  current: "current",
  cancelled: "cancelled",
  canceled: "cancelled",
  released: "released",
  planned: "planned",
  rumored: "rumored",
  "in production": "in_production",
  "post production": "post_production"
});

export function localizedStatusLabel(status, isSeries) {
  const raw = String(status || "").trim();
  const key = STATUS_KEYS[raw.toLowerCase()];
  return (
    key ? I18n.t(`${isSeries ? "series" : "movie"}_status_${key}`, {}, { fallback: raw }) : raw
  ).toUpperCase();
}
