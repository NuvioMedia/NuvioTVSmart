import {
  StatsContent,
  StatsPeriod,
  UsenetSourceStats,
  averageFirstByteMs,
  averageResponseMs,
  providerCompletion,
  searchYield,
  statsBars
} from "../../../core/usenet/usenetSourceStats.js";
import { UsenetStartupDiagnostics } from "../../../core/usenet/usenetStartupDiagnostics.js";
import { usenetProviderTestMessageKey } from "../../../core/usenet/usenetProviderTester.js";
import { I18n } from "../../../i18n/index.js";

/** Fills Android-style placeholders (%1$s, %2$d, %1$.1f, %%.
 *  The app's i18n interpolator does not know the float form. */
export function formatUsenetTemplate(template, values = []) {
  let sequential = 0;
  const formatted = values.length > 0;
  return String(template || "")
    .replace(/%%/g, "\u0000")
    .replace(/%(\d+)\$\.(\d+)f/g, (_, index, digits) =>
      Number(values[Number(index) - 1] || 0).toFixed(Number(digits))
    )
    .replace(/%(\d+)\$[sd]/g, (_, index) => String(values[Number(index) - 1] ?? ""))
    .replace(/%\.(\d+)f/g, (_, digits) => Number(values[sequential++] || 0).toFixed(Number(digits)))
    .replace(/%[sd]/g, () => String(values[sequential++] ?? ""))
    .split("\u0000")
    .join(formatted ? "%" : "%%");
}

function translator(_t) {
  return (key, values = [], fallback = "") =>
    formatUsenetTemplate(
      I18n.tTemplate(key, fallback || key),
      Array.isArray(values) ? values : [values]
    );
}

const PERIOD_LABELS = {
  [StatsPeriod.LAST_7_DAYS]: ["usenet_stats_period_7", "Last 7 days"],
  [StatsPeriod.LAST_30_DAYS]: ["usenet_stats_period_30", "Last 30 days"],
  [StatsPeriod.ALL_TIME]: ["usenet_stats_period_all", "All time"]
};
const CONTENT_LABELS = {
  [StatsContent.ALL]: ["usenet_stats_content_all", "All"],
  [StatsContent.MOVIES]: ["usenet_stats_content_movies", "Movies"],
  [StatsContent.SHOWS]: ["usenet_stats_content_shows", "Shows"]
};

export function usenetPeriodLabel(tr, period) {
  const entry = PERIOD_LABELS[period] || PERIOD_LABELS[StatsPeriod.LAST_30_DAYS];
  return tr(entry[0], [], entry[1]);
}

export function usenetContentLabel(tr, content) {
  const entry = CONTENT_LABELS[content] || CONTENT_LABELS[StatsContent.ALL];
  return tr(entry[0], [], entry[1]);
}

function formatDate(ms, withTime = false) {
  if (!Number.isFinite(Number(ms)) || Number(ms) <= 0) return "—";
  try {
    const locale = I18n.getLocale?.() || undefined;
    try {
      return withTime
        ? new Date(Number(ms)).toLocaleString(locale)
        : new Date(Number(ms)).toLocaleDateString(locale);
    } catch (_) {
      return withTime
        ? new Date(Number(ms)).toLocaleString()
        : new Date(Number(ms)).toLocaleDateString();
    }
  } catch (_) {
    return "—";
  }
}

export function formatShortBytes(bytes) {
  let value = Math.max(0, Number(bytes) || 0);
  if (value < 1024) return `${Math.round(value)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let index = -1;
  do {
    value /= 1024;
    index += 1;
  } while (value >= 1024 && index < units.length - 1);
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

function msText(value) {
  return Number.isFinite(Number(value)) && Number(value) >= 0
    ? `${Math.round(Number(value))} ms`
    : "—";
}

function durationText(object, end, start = null) {
  const source = object && typeof object === "object" ? object : {};
  if (source[end] == null) return "—";
  const endMs = Number(source[end]);
  if (!Number.isFinite(endMs)) return "—";
  if (start == null) return msText(endMs);
  if (source[start] == null) return "—";
  const startMs = Number(source[start]);
  if (!Number.isFinite(startMs)) return "—";
  return msText(endMs - startMs);
}

function diagRow(escapeHtml, label, value) {
  return `<div class="usenet-diag-row"><span class="usenet-diag-label">${escapeHtml(String(label))}</span><span class="usenet-diag-value">${escapeHtml(String(value ?? "—"))}</span></div>`;
}

function diagCard(escapeHtml, header, rowsHtml, note = "") {
  return `<div class="usenet-diag-card"><div class="usenet-diag-header">${escapeHtml(String(header || "").toUpperCase())}</div>${rowsHtml}${
    note ? `<p class="usenet-diag-note">${escapeHtml(note)}</p>` : ""
  }</div>`;
}

function renderStartupDiagnostics({ t, tr, escapeHtml }) {
  const report = UsenetStartupDiagnostics.latest();
  if (!report || typeof report !== "object") {
    return diagCard(
      escapeHtml,
      tr("usenet_last_startup", [], "Last ExoPlayer startup"),
      `<p class="usenet-diag-note">${escapeHtml(tr("usenet_diag_empty", [], "Play a Usenet stream to see its startup timings here."))}</p>`
    );
  }
  const marks = report.marksMs && typeof report.marksMs === "object" ? report.marksMs : {};
  const engine = report.engine && typeof report.engine === "object" ? report.engine : {};
  const engineMarks = engine.marksMs && typeof engine.marksMs === "object" ? engine.marksMs : {};
  const engineDurations =
    engine.durationsMs && typeof engine.durationsMs === "object" ? engine.durationsMs : {};
  const onOff = (value) => tr(value ? "diag_value_on" : "diag_value_off", [], value ? "On" : "Off");
  const row = (label, value) => diagRow(escapeHtml, label, value);

  const summaryRows = [
    row(tr("diag_label_when", [], "When"), formatDate(report.recordedAtMs, true)),
    row(tr("usenet_fast_mkv", [], "Fast MKV Startup"), onOff(Boolean(report.fastMkvStartup))),
    row(tr("usenet_fast_nzb", [], "Fast NZB Fetch"), onOff(report.fastNzbFetch !== false)),
    row(tr("usenet_diag_total", [], "Resolve to first frame"), durationText(marks, "first_frame")),
    row(
      tr("usenet_diag_boot", [], "Engine startup / reuse"),
      durationText(marks, "engine_ready", "resolve_lock_acquired")
    ),
    row(
      tr("usenet_diag_reused", [], "Engine already running"),
      onOff(Boolean(marks.sidecar_reused || marks.prepared_session_reused))
    ),
    row(
      tr("usenet_diag_session", [], "Open Usenet session"),
      durationText(marks, "session_response", "session_request")
    ),
    row(
      tr("usenet_diag_handoff", [], "Player handoff"),
      durationText(marks, "prepare", "resolved")
    ),
    row(
      tr("usenet_diag_player", [], "Prepare to first frame"),
      durationText(marks, "first_frame", "prepare")
    ),
    row(
      tr("usenet_diag_decoder", [], "Video decoder setup"),
      durationText(marks, "decoder_init_duration")
    )
  ].join("");

  const prefetchValue = engineMarks.warmup_skipped_connection_limit
    ? tr("usenet_diag_limited_connections", [], "Skipped: fewer than 3 connections")
    : engineMarks.head_article_ready && engineMarks.tail_article_ready
      ? tr("usenet_diag_head_tail_ready", [], "Head and tail ready")
      : engineMarks.warmup_started
        ? tr("usenet_diag_prefetch_partial", [], "Started; partly ready or budget limited")
        : !report.fastMkvStartup
          ? tr("diag_value_off", [], "Off")
          : tr("usenet_diag_not_applicable", [], "Not applicable");
  const ranges = Array.isArray(engine.ranges) ? engine.ranges : [];
  const waits = ranges
    .map((range) => {
      const first = Number(range?.firstByteMs);
      const start = Number(range?.startMs);
      if (!Number.isFinite(first) || first < 0 || !Number.isFinite(start)) return null;
      return first - start;
    })
    .filter((value) => value != null);
  const engineRows = [
    row(tr("usenet_diag_prefetch", [], "Startup prefetch"), prefetchValue),
    row(
      tr("usenet_diag_nzb", [], "NZB loading (including cache)"),
      durationText(engineMarks, "nzb_loaded", "pool_created")
    ),
    row(
      tr("usenet_diag_selection", [], "Select and probe video"),
      durationText(engineMarks, "content_selected", "nzb_loaded")
    ),
    row(
      tr("usenet_diag_archive", [], "RAR continuation discovery"),
      msText(engine.archiveDiscoveryMs)
    ),
    row(
      tr("usenet_diag_range_wait", [], "Longest request wait"),
      waits.length ? msText(Math.max(...waits)) : "—"
    ),
    row(
      tr("usenet_diag_head_ready", [], "Head article ready"),
      durationText(engineMarks, "head_article_ready", "warmup_started")
    ),
    row(
      tr("usenet_diag_tail_ready", [], "Tail article ready"),
      durationText(engineMarks, "tail_article_ready", "warmup_started")
    ),
    row(
      tr("usenet_diag_first_bytes", [], "Session open to media bytes"),
      durationText(engineMarks, "first_media_bytes")
    )
  ].join("");

  const stageRows = [
    row(
      tr("usenet_diag_provider_setup", [], "Provider pool setup"),
      durationText(engineMarks, "pool_created", "provider_setup_started")
    ),
    row(
      tr("usenet_diag_provider_first", [], "First NNTP metadata wait"),
      durationText(engineMarks, "first_nntp_metadata", "first_nntp_request")
    ),
    row(
      tr("usenet_diag_lookup_time", [], "NZB cache lookup"),
      durationText(engineMarks, "nzb_cache_lookup_finished", "nzb_cache_lookup_started")
    ),
    row(
      tr("usenet_diag_headers_time", [], "NZB request to headers"),
      durationText(engineMarks, "nzb_response_headers", "nzb_fetch_started")
    ),
    row(
      tr("usenet_diag_body_time", [], "NZB body read time"),
      msText(engineDurations.nzb_body_read)
    ),
    row(
      tr("usenet_diag_parse_time", [], "NZB parse / decompress work"),
      msText(engineDurations.nzb_parse_work)
    ),
    row(
      tr("usenet_diag_index_time", [], "NZB index and write"),
      durationText(engineMarks, "nzb_index_finished", "nzb_index_started")
    ),
    row(
      tr("usenet_diag_io_time", [], "Cache filesystem work"),
      msText(engineDurations.nzb_cache_io)
    ),
    row(
      tr("usenet_diag_bind_time", [], "Cache reopen"),
      durationText(engineMarks, "nzb_cache_bound", "nzb_index_finished")
    )
  ].join("");

  const nzb = engine.nzbCache && typeof engine.nzbCache === "object" ? engine.nzbCache : null;
  const lookup = !nzb
    ? "—"
    : nzb.lookup === "hit"
      ? tr("usenet_diag_nzb_hit", [], "Hit — reused from disk")
      : nzb.lookup === "disabled"
        ? tr("diag_value_off", [], "Off")
        : nzb.lookup === "miss"
          ? tr(
              nzb.reason === "expired"
                ? "usenet_diag_nzb_expired"
                : nzb.reason === "invalid"
                  ? "usenet_diag_nzb_invalid"
                  : nzb.reason === "disk_error"
                    ? "usenet_diag_nzb_disk_error"
                    : "usenet_diag_nzb_miss",
              [],
              "Miss — not cached"
            )
          : "—";
  const write = !nzb
    ? "—"
    : nzb.write === "saved"
      ? tr("usenet_diag_nzb_saved", [], "Saved")
      : nzb.write === "oversized"
        ? tr("usenet_diag_nzb_oversized", [], "Skipped — exceeds 64 MiB")
        : nzb.write === "cancelled"
          ? tr("usenet_diag_nzb_cancelled", [], "Not saved — cancelled")
          : nzb.write === "invalid"
            ? tr("usenet_diag_nzb_not_saved", [], "Not saved — invalid NZB")
            : nzb.write === "disk_error"
              ? tr("usenet_diag_nzb_disk_error", [], "Disk access failed")
              : nzb.write === "busy"
                ? tr("usenet_diag_nzb_busy", [], "Skipped — cache busy")
                : "—";
  const cacheRows = [
    row(tr("usenet_diag_nzb_cache", [], "NZB disk cache"), lookup),
    row(tr("usenet_diag_nzb_write", [], "NZB cache write"), write),
    row(
      tr("usenet_diag_nzb_size", [], "Cached NZB size"),
      nzb && (nzb.lookup === "hit" || nzb.write === "saved")
        ? `${(Number(nzb.bytes) / 1048576).toFixed(1)} MiB`
        : "—"
    ),
    ...(() => {
      const store = engine.store && typeof engine.store === "object" ? engine.store : {};
      const count = (key) => (store[key] != null ? String(store[key]) : "—");
      return [
        row(tr("usenet_diag_hits", [], "Article cache hits"), count("cacheHits")),
        row(tr("usenet_diag_joins", [], "Downloads shared"), count("sharedJoins")),
        row(tr("usenet_diag_downloads", [], "Article downloads started"), count("downloads")),
        row(tr("usenet_diag_cancelled", [], "Downloads cancelled"), count("cancellations")),
        row(
          tr("usenet_diag_memory", [], "Article buffers allocated"),
          engine.articleSlabsBytes != null && Number.isFinite(Number(engine.articleSlabsBytes))
            ? `${(Number(engine.articleSlabsBytes) / 1048576).toFixed(1)} MiB`
            : "—"
        )
      ];
    })()
  ].join("");

  return [
    diagCard(
      escapeHtml,
      tr("usenet_last_startup", [], "Last ExoPlayer startup"),
      summaryRows,
      tr("usenet_diag_overlap", [], "")
    ),
    diagCard(escapeHtml, tr("usenet_diag_engine", [], "Usenet startup · Engine"), engineRows),
    diagCard(
      escapeHtml,
      tr("usenet_diag_nzb_stages", [], "Usenet startup · NZB stages"),
      stageRows,
      tr("usenet_diag_nzb_notes", [], "")
    ),
    diagCard(escapeHtml, tr("usenet_diag_cache", [], "Usenet startup · Cache"), cacheRows)
  ].join("");
}

function barsCard(escapeHtml, title, bars) {
  if (!bars.length) return "";
  const rows = bars
    .map(
      (bar) =>
        `<div class="usenet-stats-bar"><span class="usenet-stats-bar-name">${escapeHtml(bar.name)}</span><span class="usenet-stats-bar-track"><span class="usenet-stats-bar-fill" style="width:${Math.max(0, Math.min(100, Math.round(bar.fraction * 100)))}%"></span></span><span class="usenet-stats-bar-value">${escapeHtml(String(bar.value))}</span></div>`
    )
    .join("");
  return diagCard(escapeHtml, title, rows);
}

function indexerCard({ tr, escapeHtml, indexer, period, content }) {
  const counts = UsenetSourceStats.indexer(indexer.id, period, content);
  const title = indexer.name || indexer.apiUrl || "Indexer";
  if (!counts) {
    return diagCard(
      escapeHtml,
      title,
      `<p class="usenet-diag-note">${escapeHtml(tr("usenet_stats_no_data", [], "No data yet"))}</p>`
    );
  }
  const today = UsenetSourceStats.indexerToday(indexer.id, content);
  const since = UsenetSourceStats.indexerSince(indexer.id);
  const rows = [];
  const searchParts = [];
  if (counts.failedSearches > 0)
    searchParts.push(
      tr("usenet_stats_failed", [counts.failedSearches], `${counts.failedSearches} failed`)
    );
  if (counts.pausedSearches > 0)
    searchParts.push(
      tr("usenet_stats_paused", [counts.pausedSearches], `${counts.pausedSearches} paused`)
    );
  rows.push(
    diagRow(
      escapeHtml,
      tr("usenet_stats_searches", [], "Searches"),
      searchParts.length
        ? `${counts.searches} (${searchParts.join(", ")})`
        : String(counts.searches)
    )
  );
  const yieldInfo = searchYield(counts);
  if (yieldInfo) {
    rows.push(
      diagRow(
        escapeHtml,
        tr("usenet_stats_with_results", [], "Searches with results"),
        tr(
          "usenet_stats_releases_average",
          [yieldInfo.percent, yieldInfo.averageReleases],
          `${yieldInfo.percent}% · ${yieldInfo.averageReleases} releases on average`
        )
      )
    );
  }
  rows.push(
    diagRow(
      escapeHtml,
      tr("usenet_stats_requests", [], "API requests"),
      today && today.requests > 0
        ? tr(
            "usenet_stats_with_today",
            [counts.requests, today.requests],
            `${counts.requests} · ${today.requests} today`
          )
        : String(counts.requests)
    )
  );
  const response = averageResponseMs(counts);
  if (response != null) {
    rows.push(
      diagRow(
        escapeHtml,
        tr("usenet_stats_response", [], "Average response"),
        tr("usenet_stats_ms", [response], `${response} ms`)
      )
    );
  }
  rows.push(
    diagRow(
      escapeHtml,
      tr("usenet_stats_limited", [], "Limit answers"),
      String(counts.limitedRequests)
    )
  );
  rows.push(
    diagRow(
      escapeHtml,
      tr("usenet_stats_failed_requests", [], "Failed requests"),
      String(counts.failedRequests)
    )
  );
  rows.push(
    diagRow(
      escapeHtml,
      tr("usenet_stats_grabs", [], "NZB downloads"),
      today && today.grabs > 0
        ? tr(
            "usenet_stats_with_today",
            [counts.grabs, today.grabs],
            `${counts.grabs} · ${today.grabs} today`
          )
        : String(counts.grabs)
    )
  );
  rows.push(
    diagRow(
      escapeHtml,
      tr("usenet_stats_outcomes", [], "Played / unavailable"),
      `${counts.played} / ${counts.unavailable}`
    )
  );
  if (period === StatsPeriod.ALL_TIME && since != null) {
    rows.push(diagRow(escapeHtml, tr("usenet_stats_since", [], "Since"), formatDate(since)));
  }
  return diagCard(escapeHtml, title, rows.join(""));
}

function providerCard({ tr, escapeHtml, provider, period, content }) {
  const counts = UsenetSourceStats.provider(provider.id, period, content);
  const title = provider.name || provider.host || "Provider";
  if (!counts) {
    return diagCard(
      escapeHtml,
      title,
      `<p class="usenet-diag-note">${escapeHtml(tr("usenet_stats_no_data", [], "No data yet"))}</p>`
    );
  }
  const since = UsenetSourceStats.providerSince(provider.id);
  const rows = [];
  rows.push(
    diagRow(escapeHtml, tr("usenet_stats_articles", [], "Articles served"), String(counts.articles))
  );
  const completion = providerCompletion(counts);
  if (completion != null) {
    rows.push(
      diagRow(
        escapeHtml,
        tr("usenet_stats_completion", [], "Completion"),
        tr(
          "usenet_stats_completion_value",
          [completion, counts.missing],
          `${completion}% (${counts.missing} missing)`
        )
      )
    );
  }
  rows.push(diagRow(escapeHtml, tr("usenet_stats_errors", [], "Errors"), String(counts.errors)));
  rows.push(
    diagRow(
      escapeHtml,
      tr("usenet_stats_downloaded", [], "Downloaded"),
      tr(
        "usenet_stats_gib",
        [(Number(counts.bytes) || 0) / (1024 * 1024 * 1024)],
        `${((Number(counts.bytes) || 0) / (1024 * 1024 * 1024)).toFixed(2)} GiB`
      )
    )
  );
  const firstByte = averageFirstByteMs(counts);
  if (firstByte != null) {
    rows.push(
      diagRow(
        escapeHtml,
        tr("usenet_stats_first_byte", [], "First byte"),
        tr("usenet_stats_ms", [firstByte], `${firstByte} ms`)
      )
    );
  }
  rows.push(
    diagRow(
      escapeHtml,
      tr("usenet_stats_sessions", [], "Sessions"),
      counts.failedOpens > 0
        ? tr(
            "usenet_stats_sessions_failed",
            [counts.sessions, counts.failedOpens],
            `${counts.sessions} (${counts.failedOpens} failed to open)`
          )
        : String(counts.sessions)
    )
  );
  if (period === StatsPeriod.ALL_TIME && since != null) {
    rows.push(diagRow(escapeHtml, tr("usenet_stats_since", [], "Since"), formatDate(since)));
  }
  return diagCard(escapeHtml, title, rows.join(""));
}

/**
 * Diagnostics section content below the release history: Android's startup
 * diagnostics cards, the statistics filters and bars, and one card per source.
 * `renderAction` draws a focusable settings row; the screen registered its action.
 */
export function buildUsenetDiagnosticsBody({ t, escapeHtml, config, renderAction }) {
  const tr = translator(t);
  const indexers = config?.indexers || [];
  const providers = config?.providers || [];
  const period = UsenetSourceStats.period || StatsPeriod.LAST_30_DAYS;
  const content = UsenetSourceStats.content || StatsContent.ALL;

  const statsRows = [
    renderAction({
      focusKey: "integration:usenet:statsPeriod",
      title: tr("usenet_stats_period", [], "Statistics period"),
      subtitle: tr("usenet_stats_period_desc", [], "The days the source statistics below count"),
      value: usenetPeriodLabel(tr, period)
    }),
    renderAction({
      focusKey: "integration:usenet:statsContent",
      title: tr("usenet_stats_content", [], "Statistics content"),
      subtitle: tr(
        "usenet_stats_content_desc",
        [],
        "The searches and playback the source statistics below count"
      ),
      value: usenetContentLabel(tr, content)
    })
  ].join("");

  const playedBars = statsBars(
    indexers.map((indexer) => ({
      id: indexer.id,
      name: indexer.name || indexer.apiUrl,
      value: UsenetSourceStats.indexer(indexer.id, period, content)?.played || 0
    }))
  );
  const grabBars = statsBars(
    indexers.map((indexer) => ({
      id: indexer.id,
      name: indexer.name || indexer.apiUrl,
      value: UsenetSourceStats.indexer(indexer.id, period, content)?.grabs || 0
    }))
  );
  const articleBars = statsBars(
    providers.map((provider) => ({
      id: provider.id,
      name: provider.name || provider.host,
      value: UsenetSourceStats.provider(provider.id, period, content)?.articles || 0
    }))
  );

  const sourceCards =
    indexers.length + providers.length === 0
      ? ""
      : [
          ...(playedBars.length
            ? [
                barsCard(
                  escapeHtml,
                  tr("usenet_stats_played_chart", [], "Releases played"),
                  playedBars
                )
              ]
            : []),
          ...(grabBars.length
            ? [barsCard(escapeHtml, tr("usenet_stats_grabs", [], "NZB downloads"), grabBars)]
            : []),
          ...(articleBars.length
            ? [
                barsCard(
                  escapeHtml,
                  tr("usenet_stats_articles", [], "Articles served"),
                  articleBars
                )
              ]
            : []),
          ...indexers.map((indexer) => indexerCard({ tr, escapeHtml, indexer, period, content })),
          ...providers.map((provider) =>
            providerCard({ tr, escapeHtml, provider, period, content })
          ),
          renderAction({
            focusKey: "integration:usenet:statsReset",
            title: tr("usenet_stats_reset", [], "Reset statistics"),
            subtitle: tr(
              "usenet_stats_reset_desc",
              [],
              "Clear the counts of every provider and indexer"
            )
          })
        ].join("");

  return `
    <div class="settings-stack">
      ${renderStartupDiagnostics({ t, tr, escapeHtml })}
      <div class="usenet-diag-card usenet-stats-filters">
        <div class="settings-stack">${statsRows}</div>
      </div>
      ${sourceCards}
    </div>
  `;
}

/** Android ProviderTuneDialog's content for the current run state. */
export function buildUsenetTuneView({ t, escapeHtml, state }) {
  const tr = translator(t);
  const provider = state.provider || {};
  const outcome = state.outcome;
  const running = Boolean(state.running);
  const notStarted = !running && !state.stopped && !outcome;
  const changes =
    outcome?.ok === true &&
    (Number(outcome.result.port) !== Number(provider.port) ||
      Boolean(outcome.result.tls) !== (provider.tls !== false) ||
      Number(outcome.result.connections) !== Number(provider.connections));
  const lines = [];
  if (running) {
    const progress = state.progress;
    if (!progress) {
      lines.push(tr("usenet_provider_tune_preparing", [], "Connecting to the provider…"));
    } else if (progress.phase === "limit") {
      lines.push(
        tr(
          "usenet_provider_tune_limit_running",
          [progress.connections],
          `Checking the connection limit: ${progress.connections} accepted so far…`
        )
      );
    } else if (progress.phase === "port") {
      lines.push(
        tr(
          "usenet_provider_tune_port_running",
          [progress.port, progress.connections],
          `Measuring port ${progress.port} with ${progress.connections} connections…`
        )
      );
    } else if (progress.phase === "connections") {
      lines.push(
        tr(
          "usenet_provider_tune_connections_running",
          [progress.connections],
          `Measuring ${progress.connections} connections…`
        )
      );
    }
  }
  if (outcome?.ok === true) {
    const result = outcome.result;
    lines.push(
      result.limit != null
        ? tr(
            "usenet_provider_tune_limit",
            [result.limit],
            `Connection limit: ${result.limit}. The next connection was refused.`
          )
        : tr(
            "usenet_provider_tune_no_limit",
            [result.tried],
            `Connection limit: none found up to ${result.tried} connections.`
          )
    );
    if (result.limit != null && Number(provider.connections) > result.limit) {
      lines.push(
        tr(
          "usenet_provider_tune_over_limit",
          [provider.connections],
          `The current allowance of ${provider.connections} is above the limit: playback would get refused connections.`
        )
      );
    }
    const readings = Array.isArray(result.readings) ? result.readings : [];
    const fastestReadings = readings.filter(
      (reading) =>
        Number(reading.port) === Number(result.port) &&
        Boolean(reading.tls) === Boolean(result.tls) &&
        Number(reading.connections) === Number(result.fastestConnections)
    );
    const avg = fastestReadings.length
      ? fastestReadings.reduce((sum, reading) => sum + Number(reading.mbps || 0), 0) /
        fastestReadings.length
      : 0;
    lines.push(
      tr(
        "usenet_provider_tune_fastest",
        [result.fastestConnections, String(Math.round(avg))],
        `${result.fastestConnections} connections already reach ${Math.round(avg)} Mbps.`
      )
    );
    lines.push(
      changes
        ? tr(
            "usenet_provider_tune_recommended",
            [result.port, result.connections, provider.port, provider.connections],
            `Recommended: port ${result.port} with a connection allowance of ${result.connections} (now port ${provider.port} with ${provider.connections}).`
          )
        : tr(
            "usenet_provider_tune_unchanged",
            [],
            "Nothing to apply: the current port and connection allowance are already the best choice."
          )
    );
    lines.push(
      tr(
        "usenet_provider_tune_data",
        [formatShortBytes(result.downloadedBytes)],
        `Test data downloaded: ${formatShortBytes(result.downloadedBytes)}`
      )
    );
  }
  if (outcome && outcome.ok === false) {
    const key =
      outcome.reason === "connect"
        ? usenetProviderTestMessageKey(outcome.connect || "unreachable", false)
        : outcome.reason === "test_data"
          ? "usenet_provider_tune_test_data"
          : outcome.reason === "missing_articles"
            ? "usenet_provider_tune_missing"
            : "usenet_provider_tune_too_slow";
    const fallback =
      outcome.reason === "test_data"
        ? "Could not download the test data. Check the internet connection and try again."
        : outcome.reason === "missing_articles"
          ? "This provider does not have the test articles, so its speed could not be measured."
          : outcome.reason === "too_slow"
            ? "Too little arrived to measure a speed. Try again later."
            : "Could not connect. Check the host, port and TLS setting.";
    lines.push(tr(key, [], fallback));
  }
  if (state.stopped && !running && !outcome) {
    lines.push(tr("usenet_provider_tune_stopped", [], "Stopped. Nothing was changed."));
  }
  const readings =
    outcome?.ok === true ? outcome.result.readings || [] : state.progress?.readings || [];
  readings.forEach((reading) => {
    lines.push(
      tr(
        "usenet_provider_tune_reading",
        [reading.port, reading.connections, String(Math.round(Number(reading.mbps) || 0))],
        `Port ${reading.port}, ${reading.connections} connections: ${Math.round(Number(reading.mbps) || 0)} Mbps`
      )
    );
  });
  if (!lines.length && notStarted) {
    lines.push(
      tr(
        "usenet_provider_tune_intro",
        [],
        "Checks how many connections the account accepts, then measures the download speed on the provider’s ports and with more and more connections."
      )
    );
  }

  const buttons = [];
  let primaryId = "start";
  if (running) {
    primaryId = "stop";
    buttons.push({ id: "stop", label: tr("usenet_provider_tune_stop", [], "Stop"), primary: true });
  } else if (changes) {
    primaryId = "apply";
    buttons.push({ id: "cancel", label: tr("action_cancel", [], "Cancel"), primary: false });
    buttons.push({
      id: "apply",
      label: tr("usenet_provider_tune_apply", [], "Apply"),
      primary: true
    });
  } else if (outcome || state.stopped) {
    primaryId = "close";
    buttons.push({
      id: "again",
      label: tr("usenet_provider_tune_again", [], "Run again"),
      primary: false
    });
    buttons.push({
      id: "close",
      label: tr("usenet_provider_tune_close", [], "Close"),
      primary: true
    });
  } else {
    primaryId = "start";
    buttons.push({ id: "cancel", label: tr("action_cancel", [], "Cancel"), primary: false });
    buttons.push({
      id: "start",
      label: tr("usenet_provider_tune_start", [], "Start"),
      primary: true
    });
  }
  return {
    messageHtml: `<div class="settings-text-dialog-message settings-option-dialog-message usenet-tune-message">${lines
      .map((line) => escapeHtml(line))
      .join("<br>")}</div>`,
    buttons,
    primaryId
  };
}
