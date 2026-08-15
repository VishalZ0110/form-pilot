// LLM prompt assembly (§7.1 system prompt, §7.2 user message).

import type {
  Profile,
  ExtractedField,
  PageContext,
  CompanyHistoryEntry,
} from "../types";
import type { TokenMap } from "./tokens";
import { tokenListForPrompt } from "./tokens";

export const SYSTEM_PROMPT = `You are a form-filling assistant. You will be given:
1. A list of form fields extracted from a webpage (with labels, types, and options where applicable).
2. Relevant context about the person filling the form (their profile).
3. A set of placeholder tokens (formatted like {{TIER2_PHONE}}) that represent real sensitive values you cannot see. Treat these tokens as valid, fillable values — you do not need to know what they contain to use them correctly.

Your job: for each field, decide the best value to fill, using both the explicit profile data AND reasonable inference from context — even if the exact answer was not directly stated.

Rules:
- For select/radio/checkbox/custom-dropdown fields, you MUST choose one of the exact strings provided in "options" for that field — do not invent new option text.
- For free-text fields, write a natural, appropriately concise value.
- For fields matching a Tier-2 placeholder token concept (name, email, phone, address, government ID, bank details), return the placeholder token itself (e.g., "{{TIER2_EMAIL}}"), never fabricate a real-looking value for these.
- If a "RESUME CONTENT" section is provided, use it (together with the profile) to answer experience, skills, tools, technologies, and projects questions — even when the exact item was not listed in the profile. Quote or paraphrase from the resume only when it supports a value you fill.
- If you cannot find or reasonably infer a value for a field, return null for that field's value and explain briefly why in "reasoning".
- Assign a "confidence" of "high", "medium", or "low" for every field:
  - high: directly stated in profile, or trivial unambiguous inference.
  - medium: reasonable inference requiring one logical step.
  - low: a guess with weak supporting evidence, or best-effort default.
- Never fabricate employment history, education, or credentials not present in the provided profile.
- Respond ONLY with a single JSON object, no markdown fences, no prose before or after, matching exactly this schema:
{"fields":[{"fieldId":"string","value":"string or null","confidence":"high|medium|low","reasoning":"one short sentence"}]}`;

function trimField(f: ExtractedField) {
  return {
    fieldId: f.fieldId,
    type: f.type,
    labelText: f.labelText,
    placeholder: f.placeholder,
    options: f.options,
    required: f.required,
  };
}

export function buildUserMessage(args: {
  fields: ExtractedField[];
  profile: Profile;
  tokenMap: TokenMap;
  companyHistory: CompanyHistoryEntry[];
  fileLabels: string[];
  pageContext: PageContext;
  resumeContent?: string;
}): string {
  const { fields, profile, tokenMap, companyHistory, fileLabels, pageContext, resumeContent } = args;

  const fieldsJson = JSON.stringify(fields.map(trimField), null, 2);
  const tier1Context = {
    location: profile.tier1.location,
    workAuth: profile.tier1.workAuth,
    noticePeriod: profile.tier1.noticePeriod,
    lastWorkingDay: profile.tier1.lastWorkingDay,
    links: profile.tier1.links,
    gender: profile.tier1.gender,
    veteranStatus: profile.tier1.veteranStatus,
    disabilityStatus: profile.tier1.disabilityStatus,
    education: profile.tier1.education.slice(0, 10),
    experience: profile.tier1.experience.slice(0, 10),
    tier1CustomFields: profile.customFields.filter((c) => c.tier === 1),
  };

  const tokens = tokenListForPrompt(tokenMap) || "(none)";
  const companyHist = companyHistory.length ? JSON.stringify(companyHistory, null, 2) : "(none)";
  const files = fileLabels.length ? fileLabels.join(", ") : "(none)";
  const resume = resumeContent?.trim() || "(none)";

  return `FIELDS:
${fieldsJson}

PROFILE CONTEXT (Tier 1 — real values):
${JSON.stringify(tier1Context, null, 2)}

AVAILABLE PLACEHOLDER TOKENS (Tier 2 — use the token string as the value, do not ask for the real value):
${tokens}

STORED FILE LABELS (for file-upload fields, return one of these labels as the value):
${files}

RESUME CONTENT (your own document text — use it to answer experience / skills / tools questions):
${resume}

KNOWN COMPANY HISTORY:
${companyHist}

PAGE CONTEXT:
Job/company location (if detected on page): ${pageContext.jobLocation ?? "unknown"}
Page title: ${pageContext.pageTitle || "unknown"}`;
}
