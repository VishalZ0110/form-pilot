// Field extraction (§6.1–6.5). Walks the DOM for input-like elements,
// associates labels by the priority chain in §6.2, and produces an
// ExtractedField[] plus registers live element references in fieldRegistry.

import type { ExtractedField, FieldType } from "../types";
import { registerField } from "./fieldRegistry";

const INPUT_TYPES = new Set([
  "text",
  "email",
  "tel",
  "number",
  "date",
  "url",
  "checkbox",
  "radio",
  "file",
]);

function isHidden(el: HTMLElement): boolean {
  if (el instanceof HTMLInputElement && el.type === "hidden") return true;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden") return true;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return true;
  if (rect.top < -1000 || rect.left < -1000) return true;
  return false;
}

function isHoneypot(el: HTMLElement): boolean {
  const name = `${el.getAttribute("name") ?? ""} ${el.id}`.toLowerCase();
  if (name.includes("honeypot")) return true;
  const cls = (el.className ?? "").toString().toLowerCase();
  return cls.includes("honeypot");
}

function typeForInput(input: HTMLInputElement): FieldType {
  const map: Record<string, FieldType> = {
    checkbox: "checkbox",
    radio: "radio",
    file: "file",
    email: "email",
    tel: "tel",
    number: "number",
    date: "date",
    url: "url",
  };
  return map[input.type] ?? "text";
}

function isRequired(el: HTMLElement): boolean {
  if (el.hasAttribute("required")) return true;
  if (el.getAttribute("aria-required") === "true") return true;
  return false;
}

// ---- Label association (§6.2, priority order; all signals concatenated) ----
function labelForInput(el: HTMLElement): string {
  const parts: string[] = [];
  const pushUnique = (v: string | null | undefined) => {
    const t = v?.trim();
    if (t && !parts.includes(t)) parts.push(t);
  };

  if (el.id) {
    const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    pushUnique(label?.textContent);
  }
  const wrapper = el.closest("label");
  pushUnique(wrapper?.textContent);
  pushUnique(el.getAttribute("aria-label"));
  const labelledby = el.getAttribute("aria-labelledby");
  if (labelledby) {
    for (const id of labelledby.split(/\s+/)) {
      pushUnique(document.getElementById(id)?.textContent);
    }
  }
  pushUnique(el.getAttribute("placeholder"));

  // Nearest preceding sibling text / heading within 3 ancestor levels.
  if (parts.length === 0) {
    let node: Element | null = el;
    for (let level = 0; level < 3; level++) {
      const prev = node?.previousElementSibling;
      if (prev) {
        const text = (prev.textContent ?? "").trim();
        if (text && text.length < 120) {
          pushUnique(text);
          break;
        }
      }
      node = (node as HTMLElement)?.parentElement ?? null;
      if (!node) break;
    }
  }
  pushUnique(el.getAttribute("name")); // last-resort weak signal

  return parts.join(" ");
}

function domPath(el: Element): string {
  const parts: string[] = [];
  let node: Element | null = el;
  while (node && node.nodeType === Node.ELEMENT_NODE && node.tagName !== "HTML") {
    let part = node.tagName.toLowerCase();
    if (node.id) {
      parts.unshift(`${part}#${node.id}`);
      break;
    }
    const parent = node.parentElement;
    if (parent) {
      const siblings = Array.from(parent.children).filter((c) => c.tagName === node!.tagName);
      if (siblings.length > 1) {
        part += `:nth-of-type(${siblings.indexOf(node) + 1})`;
      }
    }
    parts.unshift(part);
    node = node.parentElement;
  }
  return parts.join(" > ");
}

function optionsForSelect(el: HTMLElement): string[] {
  if (el instanceof HTMLSelectElement) {
    return Array.from(el.options).map((o) => o.textContent?.trim() ?? "");
  }
  return Array.from(el.querySelectorAll('[role="option"]')).map((o) => o.textContent?.trim() ?? "");
}

function radioGroupOptions(radio: HTMLInputElement): string[] {
  const scope = radio.form ?? radio.closest("div") ?? document;
  const all = Array.from(scope.querySelectorAll<HTMLInputElement>('input[type="radio"]')).filter(
    (r) => r.name === radio.name
  );
  return all
    .map((r) => r.closest("label")?.textContent?.trim() ?? r.parentElement?.textContent?.trim() ?? r.value)
    .filter(Boolean) as string[];
}

function currentValue(el: HTMLElement): string | undefined {
  if (el instanceof HTMLInputElement) {
    if (el.type === "checkbox" || el.type === "radio") return el.checked ? "checked" : undefined;
    if (el.type === "file") return el.files?.length ? el.files[0].name : undefined;
    return el.value || undefined;
  }
  if (el instanceof HTMLTextAreaElement) return el.value || undefined;
  if (el instanceof HTMLSelectElement) return el.value || undefined;
  return el.textContent?.trim() || undefined;
}

export interface ExtractionResult {
  fields: ExtractedField[];
}

export function extractFields(): ExtractionResult {
  const fields: ExtractedField[] = [];

  const push = (el: HTMLElement, type: FieldType, extra?: Partial<ExtractedField>) => {
    if (isHidden(el) || isHoneypot(el)) return;
    const fieldId = crypto.randomUUID();
    const field: ExtractedField = {
      fieldId,
      type,
      labelText: labelForInput(el),
      placeholder: el.getAttribute("placeholder") ?? undefined,
      required: isRequired(el),
      domPath: domPath(el),
      currentValue: currentValue(el),
      ...extra,
    };
    fields.push(field);
    registerField(fieldId, el);
  };

  // Radio groups: emit a single field per (name) group on the first radio.
  const seenRadioGroups = new Set<string>();
  for (const input of Array.from(document.querySelectorAll("input"))) {
    if (!INPUT_TYPES.has(input.type)) continue;
    if (input.type === "radio") {
      const key = `${input.name}|${(input.form?.id ?? "")}`;
      if (seenRadioGroups.has(key)) continue;
      seenRadioGroups.add(key);
      push(input, "radio", { options: radioGroupOptions(input) });
    } else {
      push(input, typeForInput(input));
    }
  }

  for (const ta of Array.from(document.querySelectorAll("textarea"))) push(ta, "textarea");
  for (const sel of Array.from(document.querySelectorAll("select"))) {
    push(sel, "select", { options: optionsForSelect(sel) });
  }
  for (const el of Array.from(document.querySelectorAll('[role="combobox"], [role="listbox"]'))) {
    push(el as HTMLElement, "custom-dropdown", { options: optionsForSelect(el as HTMLElement) });
  }
  for (const el of Array.from(document.querySelectorAll('[contenteditable="true"]'))) {
    push(el as HTMLElement, "contenteditable");
  }

  return { fields };
}

export function getPageContext(): {
  domain: string;
  pageTitle: string;
  jobLocation?: string;
  companyName?: string;
} {
  const locEl = document.querySelector('[class*="location" i], [data-testid*="location" i]');
  return {
    domain: location.hostname,
    pageTitle: document.title,
    jobLocation: locEl?.textContent?.trim() || undefined,
  };
}
