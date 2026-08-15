// Review overlay (§9). Injects a shadow-DOM'd floating panel listing every
// proposed field with confidence badge and Accept/Edit/Skip controls, honoring
// fieldConfirmationRequired (always pending) and the confidence threshold
// pre-check. Reports the final set of accepted (possibly edited) values via a
// callback to the content orchestrator.

import type { FieldProposal } from "../types";

export interface OverlayDecision {
  fieldId: string;
  labelText: string;
  accepted: boolean;
  edited: boolean;
  finalValue: string | null;
}

interface FieldRow {
  proposal: FieldProposal;
  accepted: boolean;
  edited: boolean;
  finalValue: string | null;
}

const COLORS = { high: "#1e7e34", medium: "#b26a00", low: "#b71c1c" };

export class ReviewOverlay {
  private host: HTMLElement;
  private shadow: ShadowRoot;
  private rows: FieldRow[] = [];
  private panel: HTMLDivElement | null = null;
  private dock: HTMLButtonElement | null = null;
  private collapsed = false;

  constructor(private onDone: (decisions: OverlayDecision[]) => void) {
    this.host = document.createElement("div");
    this.host.id = "formpilot-overlay-host";
    this.shadow = this.host.attachShadow({ mode: "open" });
    document.documentElement.appendChild(this.host);
  }

  render(proposal: { fields: FieldProposal[] }): void {
    this.rows = proposal.fields.map((f) => ({
      proposal: f,
      accepted: f.preChecked && !f.requiresConfirmation,
      edited: false,
      finalValue: f.value,
    }));
    this.shadow.textContent = "";
    const panel = document.createElement("div");
    panel.className = "ff-panel";

    const header = document.createElement("div");
    header.className = "ff-header";
    const title = document.createElement("h3");
    title.textContent = "Review values to fill";
    const controls = document.createElement("div");
    controls.className = "ff-controls";
    const minBtn = document.createElement("button");
    minBtn.className = "ff-iconbtn";
    minBtn.textContent = "–";
    minBtn.setAttribute("aria-label", "Minimize");
    minBtn.title = "Minimize";
    minBtn.addEventListener("click", () => this.setCollapsed(true));
    const closeBtn = document.createElement("button");
    closeBtn.className = "ff-iconbtn ff-close";
    closeBtn.textContent = "✕";
    closeBtn.setAttribute("aria-label", "Close and discard");
    closeBtn.title = "Close and discard";
    closeBtn.addEventListener("click", () => this.close());
    controls.append(minBtn, closeBtn);
    header.append(title, controls);
    panel.append(header);

    const sub = document.createElement("p");
    sub.className = "ff-sub";
    sub.textContent = "Tick the fields you want to fill. Edit any value before applying.";
    panel.append(sub);

    const list = document.createElement("div");
    list.className = "ff-list";

    for (const row of this.rows) {
      list.append(this.buildRow(row));
    }
    panel.append(list);

    const actions = document.createElement("div");
    actions.className = "ff-actions";
    const selectAll = document.createElement("button");
    selectAll.textContent = "Select all";
    const setAll = (val: boolean) => {
      for (const r of this.rows) r.accepted = val;
      this.shadow.querySelectorAll<HTMLInputElement>(".ff-row .ff-check").forEach((c) => {
        c.checked = val;
      });
    };
    selectAll.addEventListener("click", () => setAll(true));
    const deselectAll = document.createElement("button");
    deselectAll.textContent = "Deselect all";
    deselectAll.addEventListener("click", () => setAll(false));
    const fillBtn = document.createElement("button");
    fillBtn.textContent = "Fill selected";
    fillBtn.className = "ff-primary";
    fillBtn.addEventListener("click", () => this.submit());
    const cancel = document.createElement("button");
    cancel.textContent = "Cancel";
    cancel.addEventListener("click", () => this.close());
    actions.append(selectAll, deselectAll, cancel, fillBtn);
    panel.append(actions);

    // Floating dock shown when the panel is minimized — click to restore.
    const dock = document.createElement("button");
    dock.className = "ff-dock";
    dock.textContent = "📝";
    dock.setAttribute("aria-label", "Restore review panel");
    dock.title = "Restore review panel";
    dock.addEventListener("click", () => this.setCollapsed(false));
    this.dock = dock;
    this.dock.style.display = "none";

    this.panel = panel;
    this.shadow.append(this.makeStyle(), panel, dock);
  }

  private setCollapsed(collapsed: boolean): void {
    this.collapsed = collapsed;
    if (this.panel) this.panel.style.display = collapsed ? "none" : "";
    if (this.dock) this.dock.style.display = collapsed ? "flex" : "none";
    if (!collapsed) this.panel?.focus({ preventScroll: true });
  }

  private buildRow(row: FieldRow): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "ff-row";
    wrap.dataset.fieldId = row.proposal.fieldId;

    const check = document.createElement("input");
    check.type = "checkbox";
    check.className = "ff-check";
    check.checked = row.accepted;
    check.setAttribute("aria-label", `Include ${row.proposal.labelText || "this field"}`);
    check.addEventListener("change", () => {
      row.accepted = check.checked;
      if (check.checked) row.finalValue = row.proposal.value;
    });

    const label = document.createElement("label");
    label.className = "ff-label";
    label.textContent = row.proposal.labelText || "Unlabeled field";
    // Make the label clickable to toggle the checkbox for quick selection.
    label.addEventListener("click", (ev) => {
      ev.preventDefault();
      check.checked = !check.checked;
      check.dispatchEvent(new Event("change"));
    });

    const valueInput = document.createElement("input");
    valueInput.type = "text";
    valueInput.className = "ff-value";
    valueInput.value = row.finalValue ?? "";
    valueInput.placeholder = "leave blank to skip";
    valueInput.addEventListener("input", () => {
      row.finalValue = valueInput.value;
      row.edited = valueInput.value !== (row.proposal.value ?? "");
    });

    wrap.append(check, label, valueInput);
    return wrap;
  }

  private submit(): void {
    const decisions: OverlayDecision[] = this.rows
      .filter((r) => r.accepted)
      .map((r) => ({
        fieldId: r.proposal.fieldId,
        labelText: r.proposal.labelText,
        accepted: true,
        edited: r.edited,
        finalValue: r.finalValue,
      }));
    this.onDone(decisions);
    this.close();
  }

  close(): void {
    this.host.remove();
  }

  private makeStyle(): HTMLStyleElement {
    const style = document.createElement("style");
    style.textContent = `
      .ff-panel { all: initial; font: 13px/1.5 system-ui, sans-serif; background: #fff;
        color: #1a1a1a; border: 1px solid #d0d0d0; border-radius: 12px;
        box-shadow: 0 12px 40px rgba(0,0,0,.25); width: 380px; max-height: 78vh;
        overflow: auto; padding: 16px; position: fixed; top: 20px; right: 20px; z-index: 2147483647; }
      .ff-panel h3 { margin: 0 0 4px; font-size: 15px; }
      .ff-header { display: flex; align-items: center; justify-content: space-between; gap: 8px;
        position: sticky; top: -16px; background: #fff; padding: 0 0 8px; z-index: 2; }
      .ff-header h3 { margin: 0; font-size: 15px; }
      .ff-controls { display: flex; align-items: center; gap: 6px; margin-left: auto; }
      .ff-iconbtn { width: 28px; height: 28px; padding: 0; border: 1px solid #dcdcdc; border-radius: 8px;
        background: #fafafa; color: #374151; cursor: pointer; font-size: 15px; line-height: 1;
        display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto; }
      .ff-iconbtn:hover { background: #ececec; border-color: #d0d0d0; }
      .ff-iconbtn.ff-close { color: #6b7280; }
      .ff-iconbtn.ff-close:hover { background: #fdecec; border-color: #e0a3a3; color: #b71c1c; }
      .ff-dock { position: fixed; top: 20px; right: 20px; z-index: 2147483647;
        width: 48px; height: 48px; border-radius: 50%; border: 1px solid #d0d0d0; background: #fff;
        box-shadow: 0 8px 24px rgba(0,0,0,.25); font-size: 20px; line-height: 1; cursor: pointer;
        display: none; align-items: center; justify-content: center; padding: 0; margin: 0;
        box-sizing: border-box; }
      .ff-dock:hover { background: #f2f6ff; }
      .ff-sub { margin: 0 0 12px; font-size: 12px; color: #6b7280; }
      .ff-list { display: flex; flex-direction: column; gap: 10px; }
      .ff-row { display: grid; grid-template-columns: 20px minmax(0, 1fr); gap: 6px 8px; align-items: center;
        padding: 10px; border: 1px solid #eee; border-radius: 10px; min-width: 0; }
      .ff-row .ff-check { grid-row: 1 / span 2; margin: 0; width: 16px; height: 16px; align-self: center; }
      .ff-label { font-weight: 600; cursor: pointer; user-select: none; min-width: 0; }
      .ff-value { grid-column: 2; width: 100%; min-width: 0; box-sizing: border-box;
        padding: 6px 8px; border: 1px solid #ccc; border-radius: 6px; font-size: 13px; }
      .ff-value:focus { outline: none; border-color: #1565c0; box-shadow: 0 0 0 3px rgba(21,101,192,.12); }
      .ff-actions { display: flex; gap: 8px; margin-top: 16px; flex-wrap: wrap; align-items: center; }
      .ff-actions button { padding: 7px 12px; border: 1px solid #ccc; border-radius: 8px;
        background: #fafafa; color: #1a1a1a; cursor: pointer; font-size: 13px; }
      .ff-actions button:hover { background: #f0f0f0; }
      .ff-primary { background: #1565c0; color: #fff; border-color: #1565c0; margin-left: auto; font-weight: 600; }
      .ff-primary:hover { background: #0f4c8f; }
    `;
    return style;
  }
}

export function openReviewOverlay(
  fields: FieldProposal[],
  onDone: (decisions: OverlayDecision[]) => void
): ReviewOverlay {
  const overlay = new ReviewOverlay(onDone);
  overlay.render({ fields });
  return overlay;
}
