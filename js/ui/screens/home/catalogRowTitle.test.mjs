import test from "node:test";
import assert from "node:assert/strict";
import { I18n } from "../../../i18n/index.js";
import { formatCatalogRowTitle } from "./homeUtils.js";

const LABELS = {
  fr: {
    type_movie: "Film",
    type_movies: "Films",
    type_series: "Série",
    type_series_plural: "Séries"
  },
  ru: {
    type_movie: "Фильм",
    type_movies: "Фильмы",
    type_series: "Сериал",
    type_series_plural: "Сериалы"
  }
};

function useLabels(t, locale) {
  t.mock.method(I18n, "t", (key, params, options) => LABELS[locale]?.[key] ?? options.fallback);
}

test("a name already ending in the type gets no suffix (#2461)", (t) => {
  useLabels(t, "fr");
  assert.equal(formatCatalogRowTitle("Netflix Top 10 – Films", "movie"), "Netflix Top 10 – Films");
  assert.equal(
    formatCatalogRowTitle("Netflix Top 10 – Séries", "series"),
    "Netflix Top 10 – Séries"
  );
  assert.equal(formatCatalogRowTitle("Netflix Film", "movie"), "Netflix Film");
  assert.equal(formatCatalogRowTitle("Films", "movie"), "Films");
});

test("non-Latin names are recognised too", (t) => {
  useLabels(t, "ru");
  assert.equal(formatCatalogRowTitle("Новые фильмы", "movie"), "Новые фильмы");
  assert.equal(formatCatalogRowTitle("Мультфильм", "movie"), "Мультфильм - Фильм");
});

test("other names keep the localized type, like Android", (t) => {
  useLabels(t, "fr");
  assert.equal(formatCatalogRowTitle("populaire", "movie"), "Populaire - Film");
  assert.equal(formatCatalogRowTitle("Téléfilms", "movie"), "Téléfilms - Film");
  assert.equal(formatCatalogRowTitle("Films", "series"), "Films - Série");
  assert.equal(formatCatalogRowTitle("TMDB Addon Popular", "movie"), "TMDB Addon Popular - Film");
  assert.equal(formatCatalogRowTitle("Extra", "NSFW"), "Extra - NSFW");
  assert.equal(formatCatalogRowTitle("Populaire", "movie", false), "Populaire");
});
