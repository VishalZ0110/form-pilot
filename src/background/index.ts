// Background service worker. Responsibilities:
// - Listen for commands (trigger-fill) and popup START_FILL → forward to tab.
// - Aggregate EXTRACTED_FIELDS from frames, run the LLM with tier-1 profile +
//   tier-2 tokens + corrections + company history, return a FILL_PROPOSAL.
// - Serve file blobs/labels and save corrections from content-script requests.
// - Owns all IndexedDB access (extension origin).

import {
  getProfile,
  defaultProfile,
  saveProfile,
  getSettings,
  defaultSettings,
  saveSettings,
  getFiles,
  getFile,
  getCorrectionsForDomain,
  saveCorrection,
  getAllCompanyHistory,
} from "../lib/db";
import { buildTokenMap } from "../lib/tokens";
import { callLLM } from "./llmService";
import { fieldSignatureHash } from "../lib/hash";
import type {
  ExtractedField,
  PageContext,
  Correction,
  FieldProposal,
  StoredFile,
} from "../types";

// ---- trigger fill from command / action ----

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "trigger-fill") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) {
    chrome.tabs.sendMessage(tab.id, { type: "START_FILL" }).catch(() => {});
  }
});

chrome.runtime.onInstalled.addListener(async () => {
  const profile = await getProfile();
  if (!profile) await saveProfile(defaultProfile());
  const settings = await getSettings();
  if (!settings) await saveSettings(defaultSettings());
});

// ---- message router ----

interface ExtractedFieldsMsg {
  type: "EXTRACTED_FIELDS";
  fields: ExtractedField[];
  pageContext: PageContext;
}

chrome.runtime.onMessage.addListener((msg: unknown, _sender, sendResponse) => {
  (async () => {
    try {
      if (msg && typeof msg === "object") {
        const m = msg as Record<string, unknown>;

        if (m.type === "EXTRACTED_FIELDS") {
          const { fields, pageContext } = m as unknown as ExtractedFieldsMsg;
          const proposal = await buildProposal(fields, pageContext);
          sendResponse({ type: "FILL_PROPOSAL", proposal });
          return;
        }

        if (m.type === "GET_FILE_LABELS") {
          const files = await getFiles();
          sendResponse({ type: "FILE_LABELS", labels: files.map((f) => f.label) });
          return;
        }

        if (m.type === "GET_FILE_BLOB") {
          const label = m.label as string;
          const file = await getFile(label);
          sendResponse({ type: "FILE_BLOB", label, file: file ?? null });
          return;
        }

        if (m.type === "SAVE_CORRECTION") {
          const c = m.correction as Omit<Correction, "id" | "timestamp">;
          const full: Correction = { ...c, id: crypto.randomUUID(), timestamp: Date.now() };
          await saveCorrection(full);
          sendResponse({ type: "OK" });
          return;
        }
      }
      sendResponse({ type: "ERROR", message: "unknown message" });
    } catch (e) {
      sendResponse({ type: "ERROR", message: (e as Error).message });
    }
  })();
  return true; // async response
});

// ---- proposal building (token resolution, corrections, LLM) ----

async function buildProposal(fields: ExtractedField[], pageContext: PageContext) {
  const profile = (await getProfile()) ?? defaultProfile();
  const settings = (await getSettings()) ?? defaultSettings();
  const domain = pageContext.domain;

  const tokenMap = buildTokenMap(profile);
  const files = await getFiles();
  const fileLabels = files.map((f) => f.label);
  // Collect extracted resume/document text (only files the user shared with the AI).
  const shared = files.filter(
    (f): f is StoredFile & { extractedText: string } =>
      (f.shareTextWithAI !== false) && !!f.extractedText?.trim()
  );
  const resumeContent = shared
    .map((f) => `### ${f.label || f.filename}\n${f.extractedText.trim()}`)
    .join("\n\n");
  const companyHistory = await getAllCompanyHistory();

  // Pre-LLM: pull existing corrections for this domain.
  const existing = await getCorrectionsForDomain(domain);
  const bySignature = new Map(existing.map((c) => [c.fieldSignatureHash, c]));

  const needsLLM: (ExtractedField & { fieldSignatureHash: string })[] = [];
  const proposals: FieldProposal[] = [];

  for (const field of fields) {
    const labelText = field.labelText;
    const sig = await fieldSignatureHash(domain, labelText, field.type);
    const correction = bySignature.get(sig);

    const key = profileKeyForField(labelText);
    const requiresConfirmation = profile.fieldConfirmationRequired.includes(key) ||
      profile.fieldConfirmationRequired.some(
        (k) => k !== "gender" && k !== "veteranStatus" && k !== "disabilityStatus" &&
          labelText.toLowerCase().includes(k.toLowerCase())
      );

    if (correction) {
      proposals.push({
        fieldId: field.fieldId,
        labelText,
        type: field.type,
        value: correction.correctedValue,
        confidence: "high",
        source: "correction",
        requiresConfirmation,
        preChecked: true,
      });
      continue;
    }

    needsLLM.push({ ...field, fieldSignatureHash: sig });
  }

  if (needsLLM.length > 0) {
    const llm = await callLLM(settings, {
      fields: needsLLM,
      profile,
      tokenMap,
      companyHistory,
      fileLabels,
      pageContext,
      resumeContent: resumeContent || undefined,
    });
    const fieldById = new Map(fields.map((f) => [f.fieldId, f]));
    for (const r of llm.fields) {
      const field = fieldById.get(r.fieldId);
      if (!field) {
        console.warn("[formpilot] LLM returned unknown fieldId", r.fieldId);
        continue;
      }
      let value: string | null = r.value;
      if (value && value.startsWith("{{TIER2_") && value.endsWith("}}")) {
        value = tokenMap.tokenToValue.get(value.trim()) ?? null;
      }
      const key = profileKeyForField(field.labelText);
      const requiresConfirmation = profile.fieldConfirmationRequired.includes(key);
      const confRank: Record<string, number> = { high: 0.9, medium: 0.6, low: 0.3 };
      const score = confRank[r.confidence] ?? 0.3;
      proposals.push({
        fieldId: field.fieldId,
        labelText: field.labelText,
        type: field.type,
        value,
        confidence: r.confidence,
        reasoning: r.reasoning,
        source: "llm",
        requiresConfirmation,
        preChecked:
          settings.fillBehavior.autoFillHighConfidence &&
          score >= settings.fillBehavior.confidenceThreshold &&
          !requiresConfirmation &&
          value !== null,
      });
    }
  }

  const order = new Map(fields.map((f, i) => [f.fieldId, i]));
  proposals.sort((a, b) => (order.get(a.fieldId) ?? 0) - (order.get(b.fieldId) ?? 0));

  return { fields: proposals, domain, timestamp: Date.now() };
}

// Heuristic mapping of a field label to a profile key name, so
// fieldConfirmationRequired (e.g. gender/veteranStatus/disabilityStatus) can be
// matched against extracted fields.
function profileKeyForField(label: string): string {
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
  return "other";
}
