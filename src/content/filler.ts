// DOM writer (§8.1–8.6). Writes resolved values to the live elements held in
// fieldRegistry. Uses the native-setter trick for React/Vue-controlled inputs.
// NEVER auto-submits (§8.7).

import { getField } from "./fieldRegistry";
import { requestFileBlob } from "./messaging";
import type { ExtractedField } from "../types";

export interface FillOutcome {
  fieldId: string;
  success: boolean;
  needsManual: boolean;
  detail?: string;
}

function setNativeValue(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = Object.getPrototypeOf(element);
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  const setter = descriptor?.set;
  const protoObj =
    element instanceof HTMLTextAreaElement
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  const nativeSetter = Object.getOwnPropertyDescriptor(protoObj, "value")?.set;
  if (setter && setter !== nativeSetter && nativeSetter) {
    nativeSetter.call(element, value);
  } else {
    element.value = value;
  }
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

function setSelectValue(el: HTMLSelectElement, desired: string): boolean {
  const target = desired.trim().toLowerCase();
  for (const opt of Array.from(el.options)) {
    if (opt.textContent?.trim().toLowerCase() === target) {
      el.value = opt.value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }
  }
  for (const opt of Array.from(el.options)) {
    if (opt.value.toLowerCase() === target) {
      el.value = opt.value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }
  }
  return false;
}

function setRadioGroup(radio: HTMLInputElement, desired: string): boolean {
  const target = desired.trim().toLowerCase();
  const scope = radio.form ?? radio.closest("div") ?? document;
  const all = Array.from(scope.querySelectorAll<HTMLInputElement>('input[type="radio"]')).filter(
    (r) => r.name === radio.name
  );
  for (const r of all) {
    const label =
      r.closest("label")?.textContent?.trim()?.toLowerCase() ??
      r.parentElement?.textContent?.trim()?.toLowerCase() ??
      r.value.toLowerCase();
    if (label === target || r.value.toLowerCase() === target) {
      r.checked = true;
      r.dispatchEvent(new Event("click", { bubbles: true }));
      r.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }
  }
  return false;
}

function setCheckbox(el: HTMLInputElement, desired: string): void {
  const want = /^(true|yes|checked|1|on|willing|relocate)$/i.test(desired.trim()) ||
    desired.trim() === "true";
  el.checked = want;
  el.dispatchEvent(new Event("click", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function formatToPlaceholder(value: string, placeholder?: string): string {
  if (!placeholder) return value;
  const ph = placeholder.toLowerCase();
  const d = new Date(value);
  if (isNaN(d.getTime())) return value;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  if (ph.includes("mm/dd/yyyy")) return `${m}/${day}/${y}`;
  if (ph.includes("dd/mm/yyyy")) return `${day}/${m}/${y}`;
  if (ph.includes("yyyy-mm-dd")) return `${y}-${m}-${day}`;
  return value;
}

// Custom dropdown (§8.4): open, poll for options, click matching option.
async function fillCustomDropdown(el: HTMLElement, desired: string): Promise<boolean> {
  el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  el.dispatchEvent(new MouseEvent("click", { bubbles: true }));

  const deadline = Date.now() + 1500;
  const target = desired.trim().toLowerCase();
  while (Date.now() < deadline) {
    const opts = Array.from(
      document.querySelectorAll('[role="option"], [role="listbox"] [role="option"]')
    );
    const match = opts.find(
      (o) =>
        o.textContent?.trim().toLowerCase() === target ||
        (o as HTMLElement).getAttribute("data-value")?.toLowerCase() === target
    );
    if (match) {
      match.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      match.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      return true;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

async function fillFileInput(el: HTMLInputElement, label: string): Promise<boolean> {
  const stored = await requestFileBlob(label);
  if (!stored) return false;
  const file = new File([stored.blob], stored.filename, { type: stored.mimeType });
  const dt = new DataTransfer();
  dt.items.add(file);
  el.files = dt.files;
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

// Fill a single field. Returns an outcome describing success / needs-manual.
export async function fillField(field: ExtractedField, value: string): Promise<FillOutcome> {
  const el = getField(field.fieldId);
  if (!el) {
    return { fieldId: field.fieldId, success: false, needsManual: true, detail: "element not found" };
  }

  try {
    switch (field.type) {
      case "file": {
        const ok = await fillFileInput(el as HTMLInputElement, value);
        return {
          fieldId: field.fieldId,
          success: ok,
          needsManual: !ok,
          detail: ok ? undefined : "no stored file for label",
        };
      }
      case "select": {
        const ok = setSelectValue(el as HTMLSelectElement, value);
        return {
          fieldId: field.fieldId,
          success: ok,
          needsManual: !ok,
          detail: ok ? undefined : "option not matched",
        };
      }
      case "radio": {
        const ok = setRadioGroup(el as HTMLInputElement, value);
        return {
          fieldId: field.fieldId,
          success: ok,
          needsManual: !ok,
          detail: ok ? undefined : "radio option not matched",
        };
      }
      case "checkbox": {
        setCheckbox(el as HTMLInputElement, value);
        return { fieldId: field.fieldId, success: true, needsManual: false };
      }
      case "custom-dropdown": {
        const ok = await fillCustomDropdown(el, value);
        return {
          fieldId: field.fieldId,
          success: ok,
          needsManual: !ok,
          detail: ok ? undefined : "custom dropdown option not matched",
        };
      }
      case "date": {
        const el2 = el as HTMLInputElement;
        if (el2.type === "date") {
          const iso = value.length === 10 ? value : new Date(value).toISOString().slice(0, 10);
          setNativeValue(el2, iso);
          return { fieldId: field.fieldId, success: true, needsManual: false };
        }
        setNativeValue(el2, formatToPlaceholder(value, el2.placeholder));
        return { fieldId: field.fieldId, success: true, needsManual: false };
      }
      case "textarea": {
        setNativeValue(el as HTMLTextAreaElement, value);
        return { fieldId: field.fieldId, success: true, needsManual: false };
      }
      case "contenteditable": {
        el.textContent = value;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return { fieldId: field.fieldId, success: true, needsManual: false };
      }
      default: {
        setNativeValue(el as HTMLInputElement, value);
        return { fieldId: field.fieldId, success: true, needsManual: false };
      }
    }
  } catch (e) {
    return { fieldId: field.fieldId, success: false, needsManual: true, detail: (e as Error).message };
  }
}
