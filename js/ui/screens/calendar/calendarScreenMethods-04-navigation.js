import { isLayoutMirrored } from "../../../i18n/layoutDirection.js";
export function createCalendarScreenMethods04() {
  function isRtl() {
    return !isLayoutMirrored() && Boolean(this.container?.querySelector?.(".calendar-rtl"));
  }

  function closestHorizontalNode(source, candidates) {
    if (!candidates.length) {
      return null;
    }
    const sourceRect = source?.getBoundingClientRect?.();
    if (!sourceRect || candidates.length === 1) {
      return candidates[0];
    }
    const sourceCenter = sourceRect.left + sourceRect.width / 2;
    let best = candidates[0];
    let bestDistance = Number.POSITIVE_INFINITY;
    candidates.forEach((node) => {
      const rect = node?.getBoundingClientRect?.();
      if (!rect) {
        return;
      }
      const distance = Math.abs(rect.left + rect.width / 2 - sourceCenter);
      if (distance < bestDistance) {
        best = node;
        bestDistance = distance;
      }
    });
    return best;
  }

  return {
    isCalendarRtl() {
      return isRtl.call(this);
    },

    handleCalendarHeaderNavigation(code, focused) {
      if (code === 38) {
        return true;
      }
      if (code === 40) {
        const target =
          this.viewMode === "agenda"
            ? this.container?.querySelector(".calendar-agenda-day .calendar-agenda-row .focusable") ||
              this.container?.querySelector(".calendar-agenda .focusable")
            : this.container?.querySelector(".calendar-today-button");
        if (target) {
          this.setCalendarFocus(target);
        }
        return true;
      }
      return false;
    },

    handleCalendarMonthNavNavigation(code, focused) {
      if (code === 38) {
        this.focusViewModeButton(this.viewMode);
        return true;
      }
      if (code === 40) {
        const row = Array.from(this.container?.querySelectorAll(".calendar-grid .calendar-cell[data-calendar-date]") || []).slice(0, 7);
        const target = closestHorizontalNode(focused, row);
        if (target) {
          this.setCalendarFocus(target);
        }
        return true;
      }
      const buttons = Array.from(this.container?.querySelectorAll(".calendar-month-nav .focusable") || []).filter(
        (node) => !node.classList.contains("is-disabled")
      );
      const index = buttons.indexOf(focused);
      const step = code === 37 ? (this.isCalendarRtl() ? 1 : -1) : this.isCalendarRtl() ? -1 : 1;
      const target = index >= 0 ? buttons[index + step] : null;
      if (target) {
        this.setCalendarFocus(target);
        return true;
      }
      if (code === 37) {
        this.focusSidebarNode();
      }
      return true;
    },

    handleCalendarMonthGridNavigation(code, focused) {
      const cells = Array.from(this.container?.querySelectorAll(".calendar-grid .calendar-cell[data-calendar-date]") || []);
      const index = cells.indexOf(focused);
      if (index < 0) {
        return false;
      }
      const col = index % 7;
      const row = Math.floor(index / 7);
      const rowCount = Math.ceil(cells.length / 7);
      if (code === 38) {
        if (row > 0) {
          this.setCalendarFocus(cells[index - 7]);
          return true;
        }
        const navButtons = Array.from(this.container?.querySelectorAll(".calendar-month-nav .focusable") || []).filter(
          (node) => !node.classList.contains("is-disabled")
        );
        const target = closestHorizontalNode(focused, navButtons);
        if (target) {
          this.setCalendarFocus(target);
        }
        return true;
      }
      if (code === 40) {
        if (row < rowCount - 1) {
          this.setCalendarFocus(cells[index + 7]);
        }
        return true;
      }
      const rtl = this.isCalendarRtl();
      const step = code === 37 ? (rtl ? 1 : -1) : rtl ? -1 : 1;
      const nextCol = col + step;
      if (nextCol >= 0 && nextCol <= 6) {
        this.setCalendarFocus(cells[index + step]);
        return true;
      }
      // The day panel follows the grid: on its right, or on its left in RTL, where the
      // first column has nothing beside it. The sidebar is always on the left.
      if (step < 0) {
        if (!rtl) this.focusSidebarNode();
        return true;
      }
      const panelTargets = Array.from(this.container?.querySelectorAll(".calendar-day-panel .focusable") || []);
      if (!panelTargets.length) {
        return true;
      }
      const sourceRect = focused.getBoundingClientRect?.();
      const sourceCenterY = sourceRect ? sourceRect.top + sourceRect.height / 2 : 0;
      let target = panelTargets[0];
      let bestDistance = Number.POSITIVE_INFINITY;
      panelTargets.forEach((node) => {
        const rect = node.getBoundingClientRect?.();
        if (!rect) {
          return;
        }
        const distance = Math.abs(rect.top + rect.height / 2 - sourceCenterY);
        if (distance < bestDistance) {
          target = node;
          bestDistance = distance;
        }
      });
      this.setCalendarFocus(target);
      return true;
    },

    handleCalendarDayPanelNavigation(code, focused) {
      const rtl = this.isCalendarRtl();
      if (code === (rtl ? 39 : 37)) {
        this.focusSelectedCell();
        return true;
      }
      if (code === 37 || code === 39) {
        if (rtl) this.focusSidebarNode();
        return true;
      }
      const controls = Array.from(this.container?.querySelectorAll(".calendar-day-panel .focusable") || []);
      const index = controls.indexOf(focused);
      if (index < 0) {
        return true;
      }
      const target = controls[index + (code === 38 ? -1 : 1)];
      if (target) {
        this.setCalendarFocus(target);
      }
      return true;
    },

    handleCalendarAgendaNavigation(code, focused) {
      const day = focused.closest?.(".calendar-agenda-day");
      if (!day) {
        return false;
      }
      if (code === 37 || code === 39) {
        const row = focused.closest?.(".calendar-agenda-row") || day.querySelector(".calendar-agenda-row");
        const cards = Array.from(row?.querySelectorAll(".focusable") || []);
        const index = cards.indexOf(focused);
        const rtl = this.isCalendarRtl();
        const step = code === 37 ? (rtl ? 1 : -1) : rtl ? -1 : 1;
        const target = index >= 0 ? cards[index + step] : null;
        if (target) {
          this.setCalendarFocus(target);
          return true;
        }
        if (code === 37) {
          this.focusSidebarNode();
        }
        return true;
      }
      const days = Array.from(this.container?.querySelectorAll(".calendar-agenda-day") || []);
      const dayIndex = days.indexOf(day);
      const targetDay = dayIndex >= 0 ? days[dayIndex + (code === 38 ? -1 : 1)] : null;
      if (!targetDay) {
        return true;
      }
      const targetCards = Array.from(targetDay.querySelectorAll(".calendar-agenda-row .focusable"));
      const target = closestHorizontalNode(focused, targetCards);
      if (target) {
        this.setCalendarFocus(target);
      }
      return true;
    },

    handleCalendarDpadNavigation(code, focused) {
      if (!focused || this.isSidebarNode(focused)) {
        return false;
      }
      if (focused.closest?.(".calendar-header")) {
        return this.handleCalendarHeaderNavigation(code, focused);
      }
      if (focused.closest?.(".calendar-month-nav")) {
        return this.handleCalendarMonthNavNavigation(code, focused);
      }
      if (focused.matches?.(".calendar-cell[data-calendar-date]")) {
        return this.handleCalendarMonthGridNavigation(code, focused);
      }
      if (focused.closest?.(".calendar-day-panel")) {
        return this.handleCalendarDayPanelNavigation(code, focused);
      }
      if (focused.closest?.(".calendar-agenda-day")) {
        return this.handleCalendarAgendaNavigation(code, focused);
      }
      return false;
    }
  };
}
