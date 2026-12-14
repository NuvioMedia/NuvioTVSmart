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
