/**
 * Android EpisodesSection.seasonTabOrder: regular seasons ascending, specials
 * (season 0) last. Pressing past the episode row follows this order.
 */
export function seasonTabOrder(seasons = []) {
  const unique = Array.from(
    new Set(
      (Array.isArray(seasons) ? seasons : [])
        .map(Number)
        .filter((season) => Number.isFinite(season) && season >= 0)
    )
  );
  return [
    ...unique.filter((season) => season > 0).sort((left, right) => left - right),
    ...unique.filter((season) => season === 0)
  ];
}

export function adjacentSeason(seasons = [], current = 0, direction = 0) {
  const order = seasonTabOrder(seasons);
  const index = order.indexOf(Number(current));
  if (index < 0 || !direction) {
    return null;
  }
  return order[index + (direction > 0 ? 1 : -1)] ?? null;
}

// Every season tab asks for its name on each update: read the episodes once per list.
const seasonNames = new WeakMap();

/**
 * Addon-provided display name for a season group (e.g. "ซับไทย"/"พากย์ไทย"
 * when an addon splits audio tracks into pseudo-seasons). Null when absent.
 */
export function seasonDisplayName(episodes = [], season) {
  if (!Array.isArray(episodes)) return null;
  let names = seasonNames.get(episodes);
  if (!names) {
    names = new Map();
    for (const episode of episodes) {
      const name = typeof episode?.seasonName === "string" ? episode.seasonName.trim() : "";
      const number = Number(episode?.season);
      if (name && !names.has(number)) names.set(number, name);
    }
    seasonNames.set(episodes, names);
  }
  return names.get(Number(season)) || null;
}
