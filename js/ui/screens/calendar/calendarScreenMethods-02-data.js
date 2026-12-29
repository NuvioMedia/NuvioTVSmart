import * as internals from "./calendarScreen.js";

export function createCalendarScreenMethods02() {
  const {
    Router,
    ScreenUtils,
    LayoutPreferences,
    CalendarRepository,
    I18n,
    CALENDAR_FUTURE_DAYS,
    CALENDAR_PAST_DAYS,
    addMonthsToMonthKey,
    addLocalDays,
    buildCalendarDays,
    calendarFocusDayIndex,
    calendarItemKey,
    calendarWatchedKeys,
    compareMonthKeys,
    firstDayOfWeekForLocale,
    formatAirDateLabel,
    localDateFromKey,
    localDateKey,
    monthStartDate,
    monthKeyOf
  } = internals;

  return {
    isCalendarMounted() {
      return Boolean(!this.destroyed && this.container && Router.getCurrent() === "calendar");
    },

    computeCalendarModel() {
      const snapshot = this.snapshot || CalendarRepository.getCachedSnapshot();
      this.snapshot = snapshot;
      const targetIds = Array.isArray(this.targets) ? new Set(this.targets.map((target) => target.contentId)) : null;
      const series = targetIds ? snapshot.series.filter((entry) => targetIds.has(entry.contentId)) : snapshot.series;
      this.today = localDateFromKey(localDateKey(new Date()));
      this.now = Date.now();
      const today = this.today;
      const firstMonth = addMonthsToMonthKey(monthKeyOf(today), -1);
      const from = monthStartDate(firstMonth) || today;
      const to = addLocalDays(today, CALENDAR_FUTURE_DAYS);
      const locale = this.locale();
      const allDays = buildCalendarDays({
        series,
        now: this.now,
        from,
        to,
        formatAirDate: (date) => formatAirDateLabel(date, locale, today)
      });
      this.allDays = allDays;
      this.daysByDate = new Map(allDays.map((day) => [localDateKey(day.date), day]));
      const agendaFrom = addLocalDays(today, -CALENDAR_PAST_DAYS);
      this.agendaDays = allDays.filter(
        (day) => localDateKey(day.date) >= localDateKey(agendaFrom) && localDateKey(day.date) <= localDateKey(to)
      );
      const lastDataMonth = allDays.length ? monthKeyOf(allDays[allDays.length - 1].date) : monthKeyOf(today);
      const nextMonth = addMonthsToMonthKey(monthKeyOf(today), 1);
      this.firstMonth = firstMonth;
      this.lastMonth = compareMonthKeys(nextMonth, lastDataMonth) >= 0 ? nextMonth : lastDataMonth;
      if (compareMonthKeys(this.selectedMonth, this.firstMonth) < 0) {
        this.selectedMonth = this.firstMonth;
      }
      if (compareMonthKeys(this.selectedMonth, this.lastMonth) > 0) {
        this.selectedMonth = this.lastMonth;
      }
      this.focusDayIndex = calendarFocusDayIndex(this.agendaDays, today);
      // The focused episode wins over the one restored from detail, so the window keeps it when days are added.
      const restoreKey = this.pendingFocus?.kind === "card" ? this.pendingFocus.key : this.pendingRestoreKey;
      const restoreDayIndex = restoreKey
        ? this.agendaDays.findIndex((day) => (day.items || []).some((item) => calendarItemKey(item) === restoreKey))
        : -1;
      const anchorDayIndex = restoreDayIndex >= 0 ? restoreDayIndex : this.focusDayIndex;
      const maxStart = Math.max(0, this.agendaDays.length - this.agendaWindowSize);
      if (!this.agendaWindowInitialized) {
        this.agendaStart = Math.max(0, Math.min(maxStart, anchorDayIndex - 2));
        this.agendaWindowInitialized = true;
      } else if (
        restoreDayIndex >= 0 &&
        (restoreDayIndex < this.agendaStart || restoreDayIndex >= this.agendaStart + this.agendaWindowSize)
      ) {
        // Returning from detail must reveal the exact episode even when the
        // user had scrolled to a different part of the agenda.
        this.agendaStart = Math.max(0, Math.min(maxStart, restoreDayIndex - 2));
      }
      this.agendaStart = Math.max(0, Math.min(maxStart, this.agendaStart));
      this.agendaRenderedCount = Math.min(this.agendaWindowSize, Math.max(0, this.agendaDays.length - this.agendaStart));
      this.firstDayOfWeek = firstDayOfWeekForLocale(locale);
      const watched = CalendarRepository.getWatchedEpisodeMap();
      const siblings = CalendarRepository.getSiblings();
      this.watchedKeys =
        this.layoutPrefs?.blurContinueWatchingNextUp && Object.keys(watched).length
          ? calendarWatchedKeys(allDays, watched, siblings)
          : new Set();
      this.calendarItemsByKey = {};
      allDays.forEach((day) => {
        (day.items || []).forEach((item) => {
          item.date = day.date;
          this.calendarItemsByKey[calendarItemKey(item)] = item;
        });
      });
    },

    locale() {
      return I18n.getLocale();
    },

    async loadCalendarData() {
      const mountToken = this.calendarMountToken;
      const stillMounted = () => mountToken === this.calendarMountToken && this.isCalendarMounted();
      const targets = await CalendarRepository.getTargets({ force: true }).catch((error) => {
        console.warn("Calendar targets failed", error);
        return null;
      });
      if (!stillMounted()) {
        return;
      }
      if (Array.isArray(targets)) {
        this.targets = targets;
        this.pendingFocus = this.autoFocusPending ? null : this.captureFocusDescriptor();
        this.computeCalendarModel();
        this.render();
      }

      this.isRefreshing = true;
      this.updateCalendarUpdatingLabel();
      try {
        await CalendarRepository.refresh({
          targets,
          onSnapshot: (snapshot) => {
            if (!stillMounted()) {
              return;
            }
            this.snapshot = snapshot;
            this.scheduleCalendarRender();
          }
        });
      } catch (error) {
        console.warn("Calendar refresh failed", error);
      } finally {
        if (stillMounted()) {
          // This render already shows the last snapshot, so the one still scheduled would only repeat it.
          clearTimeout(this.calendarRenderTimer);
          this.calendarRenderTimer = null;
          this.isRefreshing = false;
          this.hasRefreshed = true;
          this.snapshot = CalendarRepository.getCachedSnapshot();
          if (!this.pendingFocus && !this.autoFocusPending) {
            this.pendingFocus = this.captureFocusDescriptor();
          }
          this.computeCalendarModel();
          this.render();
        }
      }
    },

    scheduleCalendarRender() {
      if (!this.isCalendarMounted()) {
        return;
      }
      if (this.calendarRenderFrame || this.calendarRenderTimer) {
        return;
      }
      const run = () => {
        this.calendarRenderFrame = null;
        this.calendarRenderTimer = null;
        if (!this.isCalendarMounted()) {
          return;
        }
        if (!this.autoFocusPending) {
          this.pendingFocus = this.captureFocusDescriptor() || this.pendingFocus;
        }
        this.computeCalendarModel();
        this.render();
      };
      // A full calendar render rebuilds the grid and the agenda. Coalesce the
      // per-batch snapshot writes so a 150-series refresh cannot repaint on
      // every response.
      this.calendarRenderTimer = setTimeout(run, 120);
    },

    applyCalendarFocus() {
      if (!this.container) {
        return false;
      }
      if (this.pendingFocus && this.applyFocusDescriptor(this.pendingFocus)) {
        this.pendingFocus = null;
        this.autoFocusPending = false;
        return true;
      }
      if (this.pendingFocus) {
        this.pendingFocus = null;
      }
      if (this.pendingRestoreKey && this.focusCalendarKey(this.pendingRestoreKey)) {
        this.pendingRestoreKey = "";
        this.autoFocusPending = false;
        return true;
      }
      if (this.container.querySelector(".focusable.focused")) {
        this.autoFocusPending = false;
        return true;
      }
      const hasDays = (this.allDays || []).length > 0;
      if (this.viewMode === "agenda") {
        if (hasDays) {
          const row =
            this.container.querySelector(`.calendar-agenda-day[data-agenda-index="${this.focusDayIndex}"]`) ||
            this.container.querySelector(".calendar-agenda-day");
          const card = row?.querySelector(".home-continue-card.focusable");
          if (card) {
            this.setCalendarFocus(card);
            this.autoFocusPending = false;
            return true;
          }
        }
        return this.focusViewModeButton(this.viewMode);
      }
      // The grid exists before any data arrives, so focus the day at once like Android.
      if (this.focusSelectedCell()) {
        this.autoFocusPending = false;
        return true;
      }
      return this.focusViewModeButton(this.viewMode);
    },

    applyFocusDescriptor(descriptor) {
      if (!descriptor || !this.container) {
        return false;
      }
      let target = null;
      if (descriptor.kind === "cell") {
        target = this.container.querySelector(`.calendar-cell[data-calendar-date="${descriptor.key}"]`);
      } else if (descriptor.kind === "panel") {
        target = this.container.querySelector(`.calendar-day-panel [data-calendar-key="${descriptor.key}"]`);
      } else if (descriptor.kind === "card") {
        target = this.container.querySelector(`[data-calendar-key="${descriptor.key}"]`);
      } else if (descriptor.kind === "view") {
        target = this.container.querySelector(`.calendar-view-mode[data-view-mode="${descriptor.mode}"]`);
      } else if (descriptor.kind === "action") {
        target = this.container.querySelector(`.focusable[data-action="${descriptor.action}"]`);
      } else if (descriptor.kind === "sidebar") {
        target = this.container.querySelector(
          `.home-sidebar .focusable[data-action="${descriptor.action}"], .modern-sidebar-panel .focusable[data-action="${descriptor.action}"]`
        );
      }
      return target ? this.setCalendarFocus(target) : false;
    },

    focusCalendarKey(key) {
      if (!key || !this.container) {
        return false;
      }
      const panelTarget = this.container.querySelector(`.calendar-day-panel [data-calendar-key="${key}"]`);
      if (panelTarget) {
        return this.setCalendarFocus(panelTarget);
      }
      const cardTarget = this.container.querySelector(`[data-calendar-key="${key}"]`);
      return cardTarget ? this.setCalendarFocus(cardTarget) : false;
    },

    setCalendarView(mode) {
      const next = mode === "agenda" ? "agenda" : "month";
      if (next === this.viewMode) {
        return;
      }
      this.viewMode = next;
      LayoutPreferences.set({ calendarViewMode: next });
      this.layoutPrefs = LayoutPreferences.get();
      this.autoFocusPending = false;
      this.pendingFocus = { kind: "view", mode: next };
      this.render();
    },

    shiftCalendarMonth(delta) {
      const target = addMonthsToMonthKey(this.selectedMonth, Number(delta) || 0);
      if (compareMonthKeys(target, this.firstMonth) < 0 || compareMonthKeys(target, this.lastMonth) > 0) {
        return false;
      }
      this.monthSlide = Number(delta) > 0 ? "next" : "prev";
      this.selectedMonth = target;
      this.selectedDate = target === monthKeyOf(this.today) ? this.today : monthStartDate(target) || this.today;
      this.pendingFocus = {
        kind: "cell",
        key: localDateKey(this.selectedDate)
      };
      this.autoFocusPending = false;
      this.render();
      return true;
    },

    jumpToCalendarDate(key, { focusPanel = false } = {}) {
      const date = localDateFromKey(key);
      if (!date) {
        return false;
      }
      const monthChanged = monthKeyOf(date) !== this.selectedMonth;
      this.monthSlide = monthChanged ? (monthKeyOf(date) > this.selectedMonth ? "next" : "prev") : "";
      this.selectedDate = date;
      this.selectedMonth = monthKeyOf(date);
      this.autoFocusPending = false;
      this.pendingFocus = focusPanel ? { kind: "panel", key: this.lastEpisodeKey || "" } : { kind: "cell", key: localDateKey(date) };
      if (focusPanel) {
        this.pendingFocus = null;
      }
      this.render();
      if (focusPanel) {
        this.focusFirstPanelControl();
      }
      return true;
    },

    selectCalendarDay(key, { focusPanel = false } = {}) {
      const date = localDateFromKey(key);
      if (!date) {
        return false;
      }
      // Focusing a leading/trailing cell updates the selected day and the panel,
      // but the visible month stays where the user put it (Android).
      this.selectedDate = date;
      this.updateCalendarSelection();
      if (focusPanel) {
        this.focusFirstPanelControl();
      }
      return true;
    },

    updateCalendarSelection() {
      if (!this.container) {
        return;
      }
      const key = localDateKey(this.selectedDate);
      this.container.querySelectorAll(".calendar-cell[data-calendar-date]").forEach((cell) => {
        cell.classList.toggle("is-selected", String(cell.dataset.calendarDate || "") === key);
      });
      const panel = this.container.querySelector("#calendarDayPanel");
      if (panel) {
        panel.innerHTML = this.renderCalendarDayPanel();
        ScreenUtils.indexFocusables(panel);
      }
    },

    focusFirstPanelControl() {
      const panel = this.container?.querySelector(".calendar-day-panel");
      const target = panel?.querySelector(".focusable");
      if (target) {
        return this.setCalendarFocus(target);
      }
      return false;
    },

    updateCalendarUpdatingLabel() {
      const label = this.container?.querySelector(".calendar-updating");
      if (!label) {
        return;
      }
      const visible = Boolean(this.isRefreshing && (this.allDays || []).length);
      label.classList.toggle("is-visible", visible);
      label.setAttribute("aria-hidden", visible ? "false" : "true");
    },

    openCalendarEpisode(key) {
      const item = this.calendarItemsByKey?.[key];
      if (!item?.contentId) {
        return false;
      }
      this.lastEpisodeKey = key;
      this.selectedDate = item.date || this.selectedDate;
      const contentType = String(item.contentType || item.type || "series");
      Router.navigate("detail", {
        itemId: item.contentId,
        itemType: contentType,
        fallbackTitle: item.name || item.contentId,
        preferredSeason: Number(item.season),
        initialSeason: Number(item.season),
        preferredEpisode: Number(item.episode),
        returnFocusSeason: Number(item.season),
        returnFocusEpisode: Number(item.episode),
        returnFocusAllowSeasonAdvance: false
      });
      return true;
    }
  };
}
