import { requestAppExit } from "../../navigation/appExit.js";
import * as internals from "./calendarScreen.js";

export function createCalendarScreenMethods01() {
  const {
    Router,
    ScreenUtils,
    RouteStateStore,
    Platform,
    LayoutPreferences,
    CalendarRepository,
    focusWithoutScroll,
    allowDpadRepeat,
    resetDpadRepeat,
    scrollFocusedIntoContainer,
    activateLegacySidebarAction,
    getRootSidebarNodes,
    getRootSidebarSelectedNode,
    getSidebarProfileState,
    isRootSidebarNode,
    isSelectedSidebarAction,
    setLegacySidebarExpanded,
    setModernSidebarExpanded,
    setModernSidebarPillIconOnly,
    calendarItemKey,
    localDateFromKey,
    localDateKey
  } = internals;

  return {
    getRouteStateKey() {
      return "calendar";
    },

    captureRouteState() {
      return {
        viewMode: this.viewMode,
        monthKey: this.selectedMonth,
        selectedDateKey: this.selectedDate ? localDateKey(this.selectedDate) : "",
        lastEpisodeKey: this.lastEpisodeKey || "",
        focus: this.captureFocusDescriptor()
      };
    },

    async mount(params = {}, context = {}) {
      this.container = document.getElementById("calendar");
      ScreenUtils.show(this.container);
      this.params = params || {};
      this.isBackNavigation = Boolean(context?.isBackNavigation);
      this.layoutPrefs = LayoutPreferences.get();
      if (this.layoutPrefs.hideCalendar) {
        ScreenUtils.hide(this.container);
        Router.navigate("home", {}, { replaceHistory: true });
        return;
      }

      this.destroyed = false;
      this.calendarMountToken = (this.calendarMountToken || 0) + 1;
      this.sidebarExpanded = false;
      this.pillIconOnly = false;
      this.focusZone = "content";
      this.lastContentFocus = null;
      this.autoFocusPending = true;
      this.hasRefreshed = false;
      this.isRefreshing = true;
      this.snapshot = null;
      this.targets = null;
      this.daysByDate = new Map();
      this.agendaDays = [];
      this.today = localDateFromKey(localDateKey(new Date()));
      this.selectedDate = localDateFromKey(localDateKey(this.today));
      this.viewMode = this.layoutPrefs.calendarViewMode === "agenda" ? "agenda" : "month";
      this.selectedMonth = this.monthKeyOf(this.selectedDate);
      this.lastEpisodeKey = "";
      this.pendingRestoreKey = "";
      this.pendingFocus = null;
      this.monthSlide = "";
      this.agendaWindowSize = 18;
      this.agendaStart = 0;
      this.agendaRenderedCount = 0;
      this.agendaWindowInitialized = false;

      const restored = this.isBackNavigation ? RouteStateStore.get("calendar") : null;
      if (!this.isBackNavigation) {
        RouteStateStore.clear("calendar");
      }
      if (restored && typeof restored === "object") {
        this.viewMode = restored.viewMode === "agenda" ? "agenda" : "month";
        this.selectedMonth = String(restored.monthKey || this.selectedMonth);
        const date = localDateFromKey(restored.selectedDateKey);
        if (date) {
          this.selectedDate = date;
        }
        this.lastEpisodeKey = String(restored.lastEpisodeKey || "");
        this.pendingRestoreKey = this.lastEpisodeKey;
        this.pendingFocus = restored.focus || null;
      }

      this.sidebarProfile = null;
      const sidebarProfilePromise = getSidebarProfileState().catch((error) => {
        console.warn("Calendar sidebar profile failed to load", error);
        return null;
      });
      getSidebarProfileState({ cacheOnly: true })
        .then((profile) => {
          if (profile && !this.destroyed && Router.getCurrent() === "calendar") {
            this.sidebarProfile = profile;
          }
        })
        .catch(() => {});

      this.snapshot = CalendarRepository.getCachedSnapshot();
      this.computeCalendarModel();
      this.render();
      this.bindEvents();

      void this.loadCalendarData();

      sidebarProfilePromise.then((profile) => {
        if (profile && !this.destroyed && Router.getCurrent() === "calendar") {
          this.sidebarProfile = profile;
        }
      });
    },

    bindEvents() {
      if (!this.container || this.container.__calendarEventsBound) {
        return;
      }
      this.container.__calendarEventsBound = true;
      this.container.addEventListener("focusin", (event) => this.handleCalendarFocusIn(event));
      this.container.addEventListener("click", (event) => this.handleCalendarClick(event));
      this.container.addEventListener("scroll", (event) => this.handleCalendarScroll(event), true);
    },

    isSidebarNode(node) {
      return isRootSidebarNode(node);
    },

    getFocusedNode() {
      return (
        this.container?.querySelector?.(".focusable.focused") ||
        (this.container?.contains?.(document.activeElement) ? document.activeElement : null)
      );
    },

    setCalendarFocus(node) {
      if (!node || !this.container?.contains(node)) {
        return false;
      }
      this.container.querySelectorAll(".focusable.focused").forEach((entry) => {
        if (entry !== node) {
          entry.classList.remove("focused");
        }
      });
      node.classList.add("focused");
      focusWithoutScroll(node);
      this.releaseAutoFocus(node);
      this.focusZone = this.isSidebarNode(node) ? "sidebar" : node.closest?.(".calendar-header") ? "header" : "content";
      if (!this.layoutPrefs?.modernSidebar) {
        setLegacySidebarExpanded(this.container, this.focusZone === "sidebar");
      }
      if (this.focusZone === "content") {
        this.lastContentFocus = node;
      }
      this.scrollCalendarNode(node);
      return true;
    },

    // Until the first shows arrive the focus waits on the button of the current view. Once it is elsewhere it stays there.
    releaseAutoFocus(node) {
      if (node.dataset.viewMode !== this.viewMode) {
        this.autoFocusPending = false;
      }
    },

    handleCalendarFocusIn(event) {
      const target = event.target?.closest?.(".focusable") || event.target;
      if (!target || !this.container?.contains(target)) {
        return;
      }
      if (!target.classList.contains("focused")) {
        this.container.querySelectorAll(".focusable.focused").forEach((entry) => {
          if (entry !== target) {
            entry.classList.remove("focused");
          }
        });
        target.classList.add("focused");
      }
      this.releaseAutoFocus(target);
      this.focusZone = this.isSidebarNode(target) ? "sidebar" : target.closest?.(".calendar-header") ? "header" : "content";
      if (!this.layoutPrefs?.modernSidebar) {
        setLegacySidebarExpanded(this.container, this.focusZone === "sidebar");
      }
      if (this.focusZone === "content") {
        this.lastContentFocus = target;
        this.scrollCalendarNode(target);
      }
      if (target.matches?.(".calendar-cell[data-calendar-date]")) {
        this.selectCalendarDay(String(target.dataset.calendarDate || ""), { focusPanel: false });
      }
    },

    handleCalendarScroll(event) {
      const target = event.target;
      if (
        !target?.classList?.contains("calendar-agenda") ||
        this.viewMode !== "agenda" ||
        this.agendaRenderedCount >= this.agendaDays.length
      ) {
        return;
      }
      if (target.scrollTop + target.clientHeight < target.scrollHeight - 240) {
        return;
      }
      const start = Math.max(0, Number(this.agendaStart) || 0);
      const previousCount = Math.max(0, Number(this.agendaRenderedCount) || 0);
      this.agendaWindowSize += 12;
      const nextCount = Math.min(this.agendaWindowSize, this.agendaDays.length - start);
      if (nextCount <= previousCount) {
        return;
      }
      const html = this.agendaDays
        .slice(start + previousCount, start + nextCount)
        .map((day, index) => this.renderAgendaDay(day, start + previousCount + index))
        .join("");
      target.insertAdjacentHTML("beforeend", html);
      this.agendaRenderedCount = nextCount;
      ScreenUtils.indexFocusables(target);
    },

    handleCalendarClick(event) {
      const target = event.target?.closest?.(".focusable");
      if (!target || !this.container?.contains(target) || this.isSidebarNode(target)) {
        return;
      }
      this.setCalendarFocus(target);
      this.activateCalendarNode(target);
    },

    activateCalendarNode(node) {
      const action = String(node?.dataset?.action || "");
      if (!action) {
        return;
      }
      if (action === "setCalendarView") {
        this.setCalendarView(String(node.dataset.viewMode || "month"));
        return;
      }
      if (action === "calendarPrevMonth") {
        this.shiftCalendarMonth(-1);
        return;
      }
      if (action === "calendarNextMonth") {
        this.shiftCalendarMonth(1);
        return;
      }
      if (action === "calendarToday") {
        this.jumpToCalendarDate(localDateKey(this.today), { focusPanel: false });
        return;
      }
      if (action === "selectCalendarDay") {
        this.selectCalendarDay(String(node.dataset.calendarDate || ""), { focusPanel: true });
        return;
      }
      if (action === "jumpToNextAiring") {
        const nextDate = String(node.dataset.nextDate || "");
        if (nextDate) {
          this.jumpToCalendarDate(nextDate, { focusPanel: false });
        }
        return;
      }
      if (action === "openCalendarEpisode") {
        this.openCalendarEpisode(String(node.dataset.calendarKey || ""));
        return;
      }
      if (this.isSidebarNode(node)) {
        activateLegacySidebarAction(action, "calendar");
        if (isSelectedSidebarAction(action, "calendar")) {
          this.focusMainNode();
        }
      }
    },

    async onKeyDown(event) {
      if (!this.container) {
        return;
      }
      if (Platform.isBackEvent(event)) {
        event?.preventDefault?.();
        const focused = this.getFocusedNode();
        if (this.isSidebarNode(focused)) {
          requestAppExit();
          return;
        }
        if (focused?.closest?.(".calendar-header")) {
          await this.focusSidebarNode();
          return;
        }
        this.focusViewModeButton(this.viewMode);
        return;
      }

      const code = Number(event?.keyCode || 0);
      if (this.layoutPrefs?.modernSidebar && !this.sidebarExpanded) {
        if (code === 40) {
          this.pillIconOnly = true;
          setModernSidebarPillIconOnly(this.container, true);
        } else if (code === 38) {
          this.pillIconOnly = false;
          setModernSidebarPillIconOnly(this.container, false);
        }
      }

      const focused = this.getFocusedNode();
      const agendaDay = focused?.closest?.(".calendar-agenda-day");
      if (agendaDay && (code === 38 || code === 40) && this.agendaDays?.length) {
        const dayIndex = Number(agendaDay.dataset.agendaIndex);
        const firstRendered = Number(this.agendaStart) || 0;
        const lastRendered = firstRendered + Math.max(0, Number(this.agendaRenderedCount) || 0) - 1;
        if (code === 40 && dayIndex === lastRendered && lastRendered < this.agendaDays.length - 1) {
          event?.preventDefault?.();
          const nextDay = this.agendaDays[lastRendered + 1];
          this.agendaWindowSize += 12;
          this.agendaRenderedCount = Math.min(this.agendaWindowSize, Math.max(0, this.agendaDays.length - firstRendered));
          this.pendingFocus = nextDay?.items?.[0] ? { kind: "card", key: calendarItemKey(nextDay.items[0]) } : null;
          this.render();
          return;
        }
        if (code === 38 && dayIndex === firstRendered && firstRendered > 0) {
          event?.preventDefault?.();
          const previousDay = this.agendaDays[firstRendered - 1];
          this.agendaStart = Math.max(0, firstRendered - 12);
          this.agendaRenderedCount = Math.min(this.agendaWindowSize, Math.max(0, this.agendaDays.length - this.agendaStart));
          this.pendingFocus = previousDay?.items?.[0] ? { kind: "card", key: calendarItemKey(previousDay.items[0]) } : null;
          this.render();
          return;
        }
      }
      if (code === 13 && focused?.dataset?.action) {
        event?.preventDefault?.();
        this.activateCalendarNode(focused);
        return;
      }
      if (this.isSidebarNode(focused) && (code === 38 || code === 40)) {
        event?.preventDefault?.();
        const nodes = getRootSidebarNodes(this.container, this.layoutPrefs).filter((node) => node.isConnected);
        const index = nodes.indexOf(focused);
        const next = nodes[Math.max(0, Math.min(nodes.length - 1, index + (code === 38 ? -1 : 1)))];
        if (next && next !== focused) {
          this.setCalendarFocus(next);
        }
        return;
      }
      if (this.isSidebarNode(focused) && code === 39) {
        event?.preventDefault?.();
        this.focusMainNode();
        return;
      }
      if (code === (this.isCalendarRtl() ? 39 : 37) && focused?.closest?.(".calendar-day-panel")) {
        event?.preventDefault?.();
        this.focusSelectedCell();
        return;
      }
      if ([37, 38, 39, 40].includes(code)) {
        if (!allowDpadRepeat(this, event, { horizontalMs: 80, verticalMs: 112 })) {
          return;
        }
        if (this.handleCalendarDpadNavigation(code, focused)) {
          event?.preventDefault?.();
          const next = this.getFocusedNode();
          if (next) {
            this.scrollCalendarNode(next);
          }
          return;
        }
        if (ScreenUtils.handleDpadNavigation(event, this.container, ".focusable")) {
          const next = this.getFocusedNode();
          if (next) {
            this.scrollCalendarNode(next);
          }
        }
      }
    },

    onKeyUp(event) {
      if ([37, 38, 39, 40].includes(Number(event?.keyCode || 0))) {
        resetDpadRepeat(this);
      }
    },

    onSidebarReselect() {
      this.focusMainNode();
    },

    async focusSidebarNode(preferredNode = null) {
      this.focusZone = "sidebar";
      if (this.layoutPrefs?.modernSidebar && !this.sidebarExpanded) {
        this.sidebarExpanded = true;
        setModernSidebarExpanded(this.container, true);
      }
      const target =
        preferredNode ||
        getRootSidebarSelectedNode(this.container, this.layoutPrefs) ||
        getRootSidebarNodes(this.container, this.layoutPrefs)[0] ||
        null;
      return target ? this.setCalendarFocus(target) : false;
    },

    async focusMainNode(preferredNode = null) {
      this.focusZone = "content";
      if (this.layoutPrefs?.modernSidebar && this.sidebarExpanded) {
        this.sidebarExpanded = false;
        setModernSidebarExpanded(this.container, false);
      }
      const remembered = this.lastContentFocus && this.container?.contains(this.lastContentFocus) ? this.lastContentFocus : null;
      const fallback =
        this.viewMode === "month"
          ? this.container?.querySelector(`.calendar-cell[data-calendar-date="${localDateKey(this.selectedDate)}"]`)
          : this.container?.querySelector(`.calendar-agenda-day[data-agenda-index="${this.focusDayIndex}"] .home-continue-card.focusable`);
      const target = preferredNode || remembered || fallback || null;
      return target ? this.setCalendarFocus(target) : false;
    },

    focusViewModeButton(mode = this.viewMode) {
      const target =
        this.container?.querySelector(
          `.calendar-view-mode[data-action="setCalendarView"][data-view-mode="${mode === "agenda" ? "agenda" : "month"}"]`
        ) || null;
      return target ? this.setCalendarFocus(target) : false;
    },

    focusSelectedCell() {
      const target = this.container?.querySelector(`.calendar-cell[data-calendar-date="${localDateKey(this.selectedDate)}"]`) || null;
      return target ? this.setCalendarFocus(target) : false;
    },

    scrollCalendarNode(node) {
      if (!node) return;
      const row = node.closest?.(".calendar-agenda-row");
      if (row && typeof node.getBoundingClientRect === "function") {
        const nodeRect = node.getBoundingClientRect();
        const rowRect = row.getBoundingClientRect();
        if (nodeRect.left < rowRect.left + 24) {
          row.scrollLeft -= rowRect.left - nodeRect.left + 24;
        } else if (nodeRect.right > rowRect.right - 24) {
          row.scrollLeft += nodeRect.right - rowRect.right + 24;
        }
      }
      const agenda = node.closest?.(".calendar-agenda");
      if (agenda) {
        scrollFocusedIntoContainer(agenda, node, { pad: 80 });
      }
      const panelList = node.closest?.(".calendar-day-list");
      if (panelList) {
        scrollFocusedIntoContainer(panelList, node, { pad: 16 });
      }
    },

    captureFocusDescriptor() {
      const focused = this.getFocusedNode();
      if (!focused) {
        return null;
      }
      if (this.isSidebarNode(focused)) {
        return { kind: "sidebar", action: String(focused.dataset.action || "") };
      }
      if (focused.matches?.(".calendar-cell")) {
        return { kind: "cell", key: String(focused.dataset.calendarDate || "") };
      }
      if (focused.closest?.(".calendar-day-panel") && focused.dataset.calendarKey) {
        return { kind: "panel", key: String(focused.dataset.calendarKey) };
      }
      if (focused.dataset.calendarKey) {
        return { kind: "card", key: String(focused.dataset.calendarKey) };
      }
      if (focused.dataset.action === "setCalendarView") {
        return { kind: "view", mode: String(focused.dataset.viewMode || "") };
      }
      return { kind: "action", action: String(focused.dataset.action || "") };
    },

    cleanup() {
      this.destroyed = true;
      resetDpadRepeat(this);
      if (this.calendarRenderFrame) {
        cancelAnimationFrame(this.calendarRenderFrame);
        this.calendarRenderFrame = null;
      }
      if (this.calendarRenderTimer) {
        clearTimeout(this.calendarRenderTimer);
        this.calendarRenderTimer = null;
      }
      this.snapshot = null;
      this.targets = null;
      this.daysByDate = new Map();
      this.agendaDays = [];
      ScreenUtils.hide(this.container);
    }
  };
}
