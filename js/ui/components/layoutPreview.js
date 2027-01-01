// The animated Home layout previews of Settings and of the first start (Android LayoutPreviewAnimation).

export function renderLayoutPreviewMarkup(layoutId) {
  const normalized = String(layoutId || "classic").toLowerCase();
  // Android CardCwStylePreview / WideCwStylePreview / PosterCwStylePreview.
  if (normalized === "cw-card" || normalized === "cw-wide" || normalized === "cw-poster") {
    return `
      <span class="settings-cw-preview settings-${normalized}">
        <span class="settings-cw-preview-art"></span>
        <span class="settings-cw-preview-line is-title"></span>
        <span class="settings-cw-preview-line is-meta"></span>
        <span class="settings-cw-preview-badge"></span>
        <span class="settings-cw-preview-track"><span class="settings-cw-preview-fill"></span></span>
      </span>
    `;
  }
  if (normalized === "modern") {
    return `
      <span class="settings-layout-preview-modern-stage">
        <span class="settings-layout-preview-modern-hero"></span>
        <span class="settings-layout-preview-modern-row">
          ${Array.from({ length: 12 }, (_, index) => `<span class="settings-layout-preview-modern-card${index % 3 === 1 ? " is-strong" : ""}"></span>`).join("")}
        </span>
      </span>
    `;
  }

  if (normalized === "grid") {
    return `
      <span class="settings-layout-preview-grid-canvas">
        ${Array.from(
          { length: 35 },
          (_, index) => `
          <span class="settings-layout-preview-grid-cell${Math.floor(index / 5) % 3 === 2 ? " is-dim" : ""}"></span>
        `
        ).join("")}
      </span>
    `;
  }

  return `
    <span class="settings-layout-preview-classic-stage">
      <span class="settings-layout-preview-classic-row is-top">
        ${Array.from({ length: 7 }, () => '<span class="settings-layout-preview-classic-card"></span>').join("")}
      </span>
      <span class="settings-layout-preview-classic-row is-featured">
        ${Array.from({ length: 7 }, () => '<span class="settings-layout-preview-classic-card is-strong"></span>').join("")}
      </span>
      <span class="settings-layout-preview-classic-row is-bottom">
        ${Array.from({ length: 7 }, () => '<span class="settings-layout-preview-classic-card"></span>').join("")}
      </span>
    </span>
  `;
}

export function setLayoutPreviewMetric(node, name, value) {
  if (!node?.style || !Number.isFinite(value)) return;
  node.style.setProperty(name, `${Math.round(value * 100) / 100}px`);
}

export function syncLayoutPreviewMetrics(root) {
  const previews = Array.from(root?.querySelectorAll?.(".settings-layout-preview") || []);
  previews.forEach((preview) => {
    const card = preview.closest?.(".settings-layout-card, .layout-choice-card");
    const cardRect = card?.getBoundingClientRect?.();
    if (!card || !cardRect) return;

    const cardStyle = getComputedStyle(card);
    const previewStyle = getComputedStyle(preview);
    const paddingX =
      (parseFloat(cardStyle.paddingLeft) || 0) + (parseFloat(cardStyle.paddingRight) || 0);
    const borderX =
      (parseFloat(cardStyle.borderLeftWidth) || 0) + (parseFloat(cardStyle.borderRightWidth) || 0);
    const previewRect = preview.getBoundingClientRect?.();
    const width = Math.max(0, previewRect?.width || cardRect.width - paddingX - borderX);
    const height = Math.max(0, parseFloat(previewStyle.height) || previewRect?.height || 224);
    if (!width || !height) return;

    if (preview.classList.contains("settings-layout-preview-modern")) {
      const cardHeight = height * 0.24;
      const cardWidth = cardHeight * 1.45;
      const gap = width * 0.03;
      setLayoutPreviewMetric(preview, "--settings-layout-modern-card-width", cardWidth);
      setLayoutPreviewMetric(preview, "--settings-layout-modern-gap", gap);
      setLayoutPreviewMetric(
        preview,
        "--settings-layout-modern-cycle-width",
        (cardWidth + gap) * 3
      );
      return;
    }

    if (preview.classList.contains("settings-layout-preview-grid")) {
      const gap = width * 0.025;
      const cardWidth = (width - gap * 6) / 5;
      const cardHeight = cardWidth * 1.4;
      setLayoutPreviewMetric(preview, "--settings-layout-grid-gap", gap);
      setLayoutPreviewMetric(preview, "--settings-layout-grid-card-width", cardWidth);
      setLayoutPreviewMetric(preview, "--settings-layout-grid-card-height", cardHeight);
      setLayoutPreviewMetric(
        preview,
        "--settings-layout-grid-canvas-height",
        cardHeight * 7 + gap * 6
      );
      setLayoutPreviewMetric(
        preview,
        "--settings-layout-grid-cycle-height",
        (cardHeight + gap) * 3
      );
      return;
    }

    if (preview.classList.contains("settings-layout-preview-classic")) {
      const rowSpacing = height * 0.04;
      const rowHeight = (height - rowSpacing * 4) / 3;
      const cardWidth = width / 5.5;
      const gap = width / 40;
      setLayoutPreviewMetric(preview, "--settings-layout-classic-row-spacing", rowSpacing);
      setLayoutPreviewMetric(preview, "--settings-layout-classic-row-height", rowHeight);
      setLayoutPreviewMetric(preview, "--settings-layout-classic-card-width", cardWidth);
      setLayoutPreviewMetric(preview, "--settings-layout-classic-gap", gap);
      setLayoutPreviewMetric(
        preview,
        "--settings-layout-classic-cycle-width",
        (cardWidth + gap) * 2
      );
    }
  });
}
