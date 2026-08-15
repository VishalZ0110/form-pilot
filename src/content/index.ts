// Content script orchestrator (entry point, runs in every frame).
// START_FILL -> extract fields -> send to background -> get proposal -> show
// review overlay -> on confirm, fill accepted fields -> save any corrections
// the user made.

import { extractFields, getPageContext } from "./extractor";
import { clearRegistry } from "./fieldRegistry";
import { fillField, type FillOutcome } from "./filler";
import { openReviewOverlay, type OverlayDecision } from "./reviewOverlay";
import { fieldSignatureHash } from "../lib/hash";
import type {
  FillProposal,
  ExtractedField,
} from "../types";

interface ProposalResponse {
  type: "FILL_PROPOSAL";
  proposal: FillProposal;
}

// ---- lightweight status toast (shown on the page during the LLM round-trip) ----

// Only render a toast in the top frame — the extension command reaches every
// frame, and we don't want duplicate toasts inside iframes.
const isTopFrame = (() => {
  try {
    return window.top === window;
  } catch {
    return false;
  }
})();

let toastHost: HTMLElement | null = null;

function showWorkingToast(message: string): void {
  if (!isTopFrame) return;
  hideToast();
  toastHost = document.createElement("div");
  toastHost.setAttribute("data-formpilot-toast", "working");
  toastHost.style.cssText = [
    "all: initial",
    "position: fixed",
    "bottom: 20px",
    "left: 50%",
    "transform: translateX(-50%)",
    "z-index: 2147483647",
    "display: flex",
    "align-items: center",
    "gap: 10px",
    "padding: 10px 16px",
    "background: #1f2430",
    "color: #fff",
    "border-radius: 10px",
    "box-shadow: 0 10px 30px rgba(0,0,0,.35)",
    "font: 13px/1.4 system-ui, sans-serif",
    "pointer-events: none",
    "opacity: 0",
    "transition: opacity .15s ease",
  ].join(";");
  const spinner = document.createElement("span");
  spinner.style.cssText = [
    "width: 14px",
    "height: 14px",
    "border: 2px solid rgba(255,255,255,.35)",
    "border-top-color: #fff",
    "border-radius: 50%",
    "display: inline-block",
    "animation: formpilot-spin .7s linear infinite",
  ].join(";");
  const label = document.createElement("span");
  label.textContent = message;
  toastHost.append(spinner, label);

  const keyframe = document.createElement("style");
  keyframe.textContent = "@keyframes formpilot-spin{to{transform:rotate(360deg)}}";
  toastHost.append(keyframe);

  (document.body || document.documentElement).appendChild(toastHost);
  requestAnimationFrame(() => {
    if (toastHost) toastHost.style.opacity = "1";
  });
}

function hideToast(): void {
  if (!toastHost) return;
  const el = toastHost;
  toastHost = null;
  el.style.opacity = "0";
  setTimeout(() => el.remove(), 200);
}

function showResultToast(message: string, ok: boolean): void {
  if (!isTopFrame) return;
  hideToast();
  toastHost = document.createElement("div");
  toastHost.setAttribute("data-formpilot-toast", "result");
  toastHost.style.cssText = [
    "all: initial",
    "position: fixed",
    "bottom: 20px",
    "left: 50%",
    "transform: translateX(-50%)",
    "z-index: 2147483647",
    "padding: 10px 16px",
    "background: " + (ok ? "#e6f4ea" : "#fdecea"),
    "color: " + (ok ? "#1e7e34" : "#b71c1c"),
    "border-radius: 10px",
    "box-shadow: 0 10px 30px rgba(0,0,0,.2)",
    "font: 13px/1.4 system-ui, sans-serif",
    "pointer-events: none",
    "opacity: 0",
    "transition: opacity .15s ease",
  ].join(";");
  toastHost.textContent = message;
  (document.body || document.documentElement).appendChild(toastHost);
  requestAnimationFrame(() => {
    if (toastHost) toastHost.style.opacity = "1";
  });
  setTimeout(() => {
    if (toastHost) {
      toastHost.style.opacity = "0";
      setTimeout(() => toastHost?.remove(), 250);
      toastHost = null;
    }
  }, 2600);
}

function sendToBackground(message: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (resp) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(resp);
    });
  });
}

function profileKeyForLabel(label: string): string {
  const l = label.toLowerCase();
  if (/first\s?name/.test(l)) return "firstName";
  if (/(last\s?name|surname)/.test(l)) return "lastName";
  if (/full\s?name/.test(l)) return "fullName";
  if (/email/.test(l)) return "email";
  if (/phone/.test(l)) return "phone";
  if (/city/.test(l)) return "city";
  if (/country/.test(l)) return "country";
  if (/gender/.test(l)) return "gender";
  if (/veteran/.test(l)) return "veteranStatus";
  if (/disab/.test(l)) return "disabilityStatus";
  return "";
}

async function handleStartFill(): Promise<void> {
  clearRegistry();
  const { fields } = extractFields();
  const pageContext = getPageContext();

  if (fields.length === 0) {
    console.info("[formpilot] No fillable fields found on this frame.");
    showResultToast("No fillable fields found on this page.", false);
    return;
  }
  console.info(`[formpilot] Extracted ${fields.length} field(s); requesting proposal.`);

  showWorkingToast("Preparing your answers…");

  let resp: unknown;
  try {
    resp = await sendToBackground({
      type: "EXTRACTED_FIELDS",
      fields,
      pageContext,
    });
  } catch (e) {
    hideToast();
    console.error("[formpilot] Failed to get proposal:", (e as Error).message);
    alert(`Form Pilot: ${(e as Error).message}`);
    return;
  }

  if (resp && typeof resp === "object" && (resp as { type: string }).type === "ERROR") {
    hideToast();
    const message = (resp as { message?: string }).message ?? "unknown error";
    alert(`Form Pilot: ${message}`);
    return;
  }

  if (!resp || (resp as { type: string }).type !== "FILL_PROPOSAL") {
    hideToast();
    alert("Form Pilot: unexpected response from background.");
    return;
  }

  const proposal = (resp as ProposalResponse).proposal;

  if (proposal.fields.length === 0) {
    hideToast();
    showResultToast("No values could be prepared for this form.", false);
    return;
  }

  // The review panel now provides the visual state; clear the loading toast.
  hideToast();
  openReviewOverlay(proposal.fields, async (decisions: OverlayDecision[]) => {
    await applyDecisions(proposal, fields, decisions);
  });
}

async function applyDecisions(
  proposal: FillProposal,
  fields: ExtractedField[],
  decisions: OverlayDecision[]
): Promise<void> {
  const fieldById = new Map(fields.map((f) => [f.fieldId, f]));
  const outcomes: FillOutcome[] = [];

  for (const d of decisions) {
    const field = fieldById.get(d.fieldId);
    if (!field) continue;
    if (d.finalValue == null || d.finalValue.trim() === "") {
      outcomes.push({ fieldId: d.fieldId, success: false, needsManual: true, detail: "skipped" });
      continue;
    }
    const outcome = await fillField(field, d.finalValue.trim());
    outcomes.push(outcome);

    // Learning loop (§9.5): if the user edited the value, save a correction so
    // future visits skip the LLM for this field on this domain.
    if (d.edited) {
      const sig = await fieldSignatureHash(proposal.domain, d.labelText || field.labelText, field.type);
      try {
        await sendToBackground({
          type: "SAVE_CORRECTION",
          correction: {
            domain: proposal.domain,
            fieldSignatureHash: sig,
            fieldLabelRaw: field.labelText,
            correctedValue: d.finalValue.trim(),
            profileKeyUsed: profileKeyForLabel(field.labelText),
          },
        });
      } catch (e) {
        console.warn("[formpilot] Failed to save correction:", (e as Error).message);
      }
    }
  }

  const ok = outcomes.filter((o) => o.success).length;
  const manual = outcomes.filter((o) => o.needsManual).length;
  console.info(`[formpilot] Fill complete: ${ok} filled, ${manual} need manual input.`);
  if (outcomes.length === 0) {
    showResultToast("Nothing selected to fill.", false);
  } else {
    showResultToast(`Filled ${ok} field${ok === 1 ? "" : "s"}${manual ? ` · ${manual} skipped` : ""}.`, ok > 0);
  }
}

chrome.runtime.onMessage.addListener((msg: unknown, _sender, sendResponse) => {
  if (msg && typeof msg === "object" && (msg as { type: string }).type === "START_FILL") {
    handleStartFill()
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: (e as Error).message }));
    return true; // async
  }
});
