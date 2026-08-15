import {
  getProfile,
  saveProfile,
  defaultProfile,
  getSettings,
  saveSettings,
  defaultSettings,
  getFiles,
  addFile,
  deleteFile,
  getAllCompanyHistory,
  saveCompanyHistory,
  deleteCompanyHistory,
  getAllCorrections,
  deleteCorrection,
} from "../lib/db";
import { testConnection } from "../background/llmService";
import { extractTextFromFile } from "../lib/extractText";
import type {
  Settings,
  StoredFile,
  Profile,
  EducationEntry,
  ExperienceEntry,
  CustomField,
} from "../types";

const input = (id: string) => document.getElementById(id) as HTMLInputElement | null;
const valueOf = (id: string) => (input(id)?.value ?? "").trim();
const setValue = (id: string, v: string) => { const el = input(id); if (el) el.value = v ?? ""; };
const checkedOf = (id: string) => !!input(id)?.checked;
const setChecked = (id: string, v: boolean) => { const el = input(id); if (el) el.checked = !!v; };

function flashStatus(id: string, text = `Saved at ${new Date().toLocaleTimeString()}`, color = "#1e7e34") {
  const el = document.getElementById(id) as HTMLParagraphElement | null;
  if (!el) return;
  el.textContent = text;
  el.style.color = color;
}

// ============================================================
// AI / LLM settings
// ============================================================

async function loadLLMSettings(): Promise<void> {
  const s = (await getSettings()) ?? defaultSettings();
  setValue("llm-base-url", s.llm.baseUrl);
  setValue("llm-api-key", s.llm.apiKey);
  setValue("llm-model-id", s.llm.modelId);
  setValue("llm-timeout", String(Math.round((s.llm.timeoutMs ?? 120000) / 1000)));
  setChecked("autofill-hi", s.fillBehavior.autoFillHighConfidence);
  setValue("threshold", String(s.fillBehavior.confidenceThreshold));
}

function readLLMSettings(current: Settings): Settings {
  const next: Settings = { ...current };
  next.llm = {
    baseUrl: valueOf("llm-base-url"),
    apiKey: valueOf("llm-api-key"),
    modelId: valueOf("llm-model-id"),
    timeoutMs: Math.max(5, Number(valueOf("llm-timeout")) || 120) * 1000,
  };
  next.fillBehavior.autoFillHighConfidence = checkedOf("autofill-hi");
  const thr = Number(valueOf("threshold"));
  next.fillBehavior.confidenceThreshold = Number.isFinite(thr)
    ? Math.min(1, Math.max(0, thr))
    : current.fillBehavior.confidenceThreshold;
  return next;
}

async function saveLLMSettings(): Promise<void> {
  const settings = readLLMSettings((await getSettings()) ?? defaultSettings());
  await saveSettings(settings);
  flashStatus("llm-status");
}

async function runTestConnection(settings: Settings): Promise<void> {
  const status = document.getElementById("llm-status") as HTMLParagraphElement;
  status.textContent = "Testing…";
  status.style.color = "#555";
  const result = await testConnection(settings);
  settings.lastConnectionTest = {
    success: result.success,
    message: result.message,
    timestamp: Date.now(),
    latencyMs: result.latencyMs,
  };
  await saveSettings(settings);
  status.textContent = result.success
    ? `Success${result.latencyMs ? ` in ${result.latencyMs}ms` : ""} — ${result.message}`
    : `Failed — ${result.message}`;
  status.style.color = result.success ? "#1e7e34" : "#b71c1c";
}

// ============================================================
// Personal
// ============================================================

async function loadPersonal(p: Profile): Promise<void> {
  setValue("pf-first", p.tier2.firstName);
  setValue("pf-middle", p.tier2.middleName ?? "");
  setValue("pf-last", p.tier2.lastName);
  setValue("pf-gender", p.tier1.gender);
  setValue("pf-email", p.tier2.email);
  setValue("pf-phone", p.tier2.phone);
  setValue("pf-veteran", p.tier1.veteranStatus);
  setValue("pf-disability", p.tier1.disabilityStatus);
}

async function savePersonal(): Promise<void> {
  const p = (await getProfile()) ?? defaultProfile();
  p.tier2.firstName = valueOf("pf-first");
  p.tier2.middleName = valueOf("pf-middle") || undefined;
  p.tier2.lastName = valueOf("pf-last");
  p.tier2.fullName = `${p.tier2.firstName} ${p.tier2.middleName ?? ""} ${p.tier2.lastName}`.replace(/\s+/g, " ").trim();
  p.tier2.email = valueOf("pf-email");
  p.tier2.phone = valueOf("pf-phone");
  p.tier1.gender = valueOf("pf-gender");
  p.tier1.veteranStatus = valueOf("pf-veteran");
  p.tier1.disabilityStatus = valueOf("pf-disability");
  await saveProfile(p);
  flashStatus("personal-status");
}

// ============================================================
// Address
// ============================================================

async function loadAddress(p: Profile): Promise<void> {
  setValue("pf-addr-line1", p.tier2.address.line1);
  setValue("pf-addr-line2", p.tier2.address.line2 ?? "");
  setValue("pf-city", p.tier1.location.city || p.tier2.address.city);
  setValue("pf-state", p.tier1.location.state || p.tier2.address.state);
  setValue("pf-zip", p.tier2.address.zip);
  setValue("pf-country", p.tier1.location.country || p.tier2.address.country);
}

async function saveAddress(): Promise<void> {
  const p = (await getProfile()) ?? defaultProfile();
  const city = valueOf("pf-city");
  const state = valueOf("pf-state");
  const country = valueOf("pf-country");
  p.tier2.address.line1 = valueOf("pf-addr-line1");
  p.tier2.address.line2 = valueOf("pf-addr-line2") || undefined;
  p.tier2.address.city = city;
  p.tier2.address.state = state;
  p.tier2.address.zip = valueOf("pf-zip");
  p.tier2.address.country = country;
  // Mirror into tier1.location so it is visible to the LLM.
  p.tier1.location.city = city;
  p.tier1.location.state = state;
  p.tier1.location.country = country;
  await saveProfile(p);
  flashStatus("address-status");
}

// ============================================================
// Compensation
// ============================================================

async function loadCompensation(p: Profile): Promise<void> {
  setValue("pf-current-ctc", p.tier2.currentCTC);
  setValue("pf-expected-ctc", p.tier2.expectedCTC);
}

async function saveCompensation(): Promise<void> {
  const p = (await getProfile()) ?? defaultProfile();
  p.tier2.currentCTC = valueOf("pf-current-ctc");
  p.tier2.expectedCTC = valueOf("pf-expected-ctc");
  await saveProfile(p);
  flashStatus("compensation-status");
}

// ============================================================
// Work auth & notice
// ============================================================

async function loadWorkAuth(p: Profile): Promise<void> {
  setValue("pf-workauth", p.tier1.workAuth.category);
  setValue("pf-notice", p.tier1.noticePeriod);
  setValue("pf-lastworkingday", p.tier1.lastWorkingDay ?? "");
  setValue("pf-workauth-details", p.tier1.workAuth.details ?? "");
}

async function saveWorkAuth(): Promise<void> {
  const p = (await getProfile()) ?? defaultProfile();
  p.tier1.workAuth.category = valueOf("pf-workauth");
  p.tier1.workAuth.details = valueOf("pf-workauth-details") || undefined;
  p.tier1.noticePeriod = valueOf("pf-notice");
  p.tier1.lastWorkingDay = valueOf("pf-lastworkingday");
  await saveProfile(p);
  flashStatus("work-auth-status");
}

// ============================================================
// Education
// ============================================================

function emptyEducation(): EducationEntry {
  return { degree: "", field: "", institution: "", startYear: "", endYear: "", gpa: "" };
}

function educationCard(e: EducationEntry, idx: number): HTMLDivElement {
  const card = document.createElement("div");
  card.className = "row-card";
  const head = document.createElement("div");
  head.className = "row-head";
  const title = document.createElement("span");
  title.className = "row-title";
  title.textContent = e.institution || `Entry ${idx + 1}`;
  const del = document.createElement("button");
  del.className = "small danger";
  del.textContent = "Remove";
  del.addEventListener("click", () => card.remove());
  head.append(title, del);

  const grid = document.createElement("div");
  grid.className = "grid";

  const field = (label: string, id: string, value: string, type = "text") => {
    const wrap = document.createElement("div");
    const lab = document.createElement("label");
    lab.className = "field";
    lab.textContent = label;
    const inp = document.createElement("input");
    inp.type = type;
    inp.id = id;
    inp.value = value;
    inp.dataset.path = label;
    wrap.append(lab, inp);
    return wrap;
  };

  grid.append(
    field("Degree", `edu-${idx}-degree`, e.degree),
    field("Field of study", `edu-${idx}-field`, e.field),
    field("Institution", `edu-${idx}-inst`, e.institution),
    field("Start year", `edu-${idx}-start`, e.startYear),
    field("End year", `edu-${idx}-end`, e.endYear),
    field("GPA (optional)", `edu-${idx}-gpa`, e.gpa ?? "")
  );
  card.append(head, grid);
  return card;
}

async function renderEducation(p: Profile): Promise<void> {
  const list = document.getElementById("education-list") as HTMLDivElement;
  list.textContent = "";
  (p.tier1.education.length ? p.tier1.education : [emptyEducation()]).forEach((e, i) =>
    list.append(educationCard(e, i))
  );
  if (!p.tier1.education.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No education added yet.";
    list.prepend(empty);
  }
}

function readEducationFromDOM(p: Profile): void {
  const cards = Array.from(
    (document.getElementById("education-list") as HTMLDivElement).querySelectorAll(".row-card")
  );
  p.tier1.education = cards.map((card) => {
    const val = (label: string) =>
      (card.querySelector<HTMLInputElement>(`input[data-path="${label}"]`)?.value ?? "").trim();
    return {
      degree: val("Degree"),
      field: val("Field of study"),
      institution: val("Institution"),
      startYear: val("Start year"),
      endYear: val("End year"),
      gpa: val("GPA (optional)") || undefined,
    };
  }).filter((e) => e.degree || e.institution);
}

async function saveEducation(): Promise<void> {
  const p = (await getProfile()) ?? defaultProfile();
  readEducationFromDOM(p);
  await saveProfile(p);
  await renderEducation(p);
  flashStatus("education-status");
}

// ============================================================
// Experience
// ============================================================

function emptyExperience(): ExperienceEntry {
  return { company: "", title: "", startDate: "", endDate: "", current: false, description: "" };
}

function experienceCard(e: ExperienceEntry, idx: number): HTMLDivElement {
  const card = document.createElement("div");
  card.className = "row-card";
  const head = document.createElement("div");
  head.className = "row-head";
  const title = document.createElement("span");
  title.className = "row-title";
  title.textContent = e.company || `Entry ${idx + 1}`;
  const del = document.createElement("button");
  del.className = "small danger";
  del.textContent = "Remove";
  del.addEventListener("click", () => card.remove());
  head.append(title, del);

  const grid = document.createElement("div");
  grid.className = "grid";

  const field = (label: string, id: string, value: string, type = "text") => {
    const wrap = document.createElement("div");
    const lab = document.createElement("label");
    lab.className = "field";
    lab.textContent = label;
    const inp = document.createElement("input");
    inp.type = type;
    inp.id = id;
    inp.value = value;
    inp.dataset.path = label;
    wrap.append(lab, inp);
    return wrap;
  };

  const descWrap = document.createElement("div");
  descWrap.className = "full";
  const descLab = document.createElement("label");
  descLab.className = "field";
  descLab.textContent = "Description";
  const desc = document.createElement("textarea");
  desc.id = `exp-${idx}-desc`;
  desc.value = e.description;
  desc.dataset.path = "Description";
  const descHint = document.createElement("p");
  descHint.className = "helper";
  descHint.textContent = "Describe your responsibilities, projects, technologies, and achievements. This information may be shared with the AI when answering relevant form questions.";
  descWrap.append(descLab, desc, descHint);

  const curWrap = document.createElement("div");
  curWrap.className = "full";
  const curLabel = document.createElement("label");
  curLabel.className = "check";
  const curInput = document.createElement("input");
  curInput.type = "checkbox";
  curInput.id = `exp-${idx}-current`;
  curInput.checked = e.current;
  curInput.dataset.path = "current";
  curLabel.append(curInput, document.createTextNode(" I currently work here"));
  curWrap.append(curLabel);

  grid.append(
    field("Company", `exp-${idx}-company`, e.company),
    field("Role / title", `exp-${idx}-title`, e.title),
    field("Start", `exp-${idx}-start`, e.startDate, "month"),
    field("End", `exp-${idx}-end`, e.endDate, "month"),
    descWrap,
    curWrap
  );
  card.append(head, grid);
  return card;
}

async function renderExperience(p: Profile): Promise<void> {
  const list = document.getElementById("experience-list") as HTMLDivElement;
  list.textContent = "";
  (p.tier1.experience.length ? p.tier1.experience : [emptyExperience()]).forEach((e, i) =>
    list.append(experienceCard(e, i))
  );
  if (!p.tier1.experience.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No work experience added yet.";
    list.prepend(empty);
  }
}

function readExperienceFromDOM(p: Profile): void {
  const cards = Array.from(
    (document.getElementById("experience-list") as HTMLDivElement).querySelectorAll(".row-card")
  );
  p.tier1.experience = cards.map((card) => {
    const val = (label: string) =>
      (card.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-path="${label}"]`) as HTMLInputElement | null)?.value.trim() ?? "";
    const current = !!(card.querySelector<HTMLInputElement>('[data-path="current"]') as HTMLInputElement | null)?.checked;
    return {
      company: val("Company"),
      title: val("Role / title"),
      startDate: val("Start"),
      endDate: val("End"),
      current,
      description: val("Description"),
    };
  }).filter((e) => e.company || e.title);
}

async function saveExperience(): Promise<void> {
  const p = (await getProfile()) ?? defaultProfile();
  readExperienceFromDOM(p);
  await saveProfile(p);
  await renderExperience(p);
  flashStatus("experience-status");
}

// ============================================================
// Links
// ============================================================

async function loadLinks(p: Profile): Promise<void> {
  setValue("pf-linkedin", p.tier1.links.linkedin ?? "");
  setValue("pf-github", p.tier1.links.github ?? "");
  setValue("pf-portfolio", p.tier1.links.portfolio ?? "");
  setValue("pf-website", p.tier1.links.website ?? "");
}

async function saveLinks(): Promise<void> {
  const p = (await getProfile()) ?? defaultProfile();
  p.tier1.links.linkedin = valueOf("pf-linkedin") || undefined;
  p.tier1.links.github = valueOf("pf-github") || undefined;
  p.tier1.links.portfolio = valueOf("pf-portfolio") || undefined;
  p.tier1.links.website = valueOf("pf-website") || undefined;
  await saveProfile(p);
  flashStatus("links-status");
}

// ============================================================
// Generic list helpers (gov IDs, bank details, custom fields)
// ============================================================

type KeyValuePair = { label: string; value: string };

function kvCard(existing: KeyValuePair, idx: number, labelField: string, valueField: string): HTMLDivElement {
  const card = document.createElement("div");
  card.className = "row-card";
  const grid = document.createElement("div");
  grid.className = "grid";
  const mk = (wrapLabel: string, id: string, val: string) => {
    const wrap = document.createElement("div");
    const lab = document.createElement("label");
    lab.className = "field";
    lab.textContent = wrapLabel;
    const inp = document.createElement("input");
    inp.id = id;
    inp.value = val;
    inp.dataset.path = wrapLabel;
    wrap.append(lab, inp);
    return wrap;
  };
  const delWrap = document.createElement("div");
  const del = document.createElement("button");
  del.className = "small danger";
  del.textContent = "Remove";
  del.addEventListener("click", () => card.remove());
  delWrap.append(del);

  grid.append(
    mk(labelField, `${labelField.toLowerCase().replace(/\s+/g, "-")}-${idx}-label`, existing.label),
    mk(valueField, `${valueField.toLowerCase().replace(/\s+/g, "-")}-${idx}-value`, existing.value),
    delWrap
  );
  card.append(grid);
  return card;
}

function readKVFromDOM(containerId: string, labelPath: string, valuePath: string): KeyValuePair[] {
  const container = document.getElementById(containerId) as HTMLDivElement;
  const cards = Array.from(container.querySelectorAll(".row-card"));
  return cards
    .map((card) => {
      const label = (card.querySelector<HTMLInputElement>(`[data-path="${labelPath}"]`)?.value ?? "").trim();
      const value = (card.querySelector<HTMLInputElement>(`[data-path="${valuePath}"]`)?.value ?? "").trim();
      return { label, value };
    })
    .filter((x) => x.label || x.value);
}

async function renderGovIds(p: Profile): Promise<void> {
  const list = document.getElementById("govids-list") as HTMLDivElement;
  list.textContent = "";
  const items = p.tier2.governmentIds;
  (items.length ? items : [{ label: "", value: "" }]).forEach((it, i) =>
    list.append(kvCard(it, i, "Label", "Value"))
  );
  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No identification details added yet.";
    list.prepend(empty);
  }
}

async function saveGovIds(): Promise<void> {
  const p = (await getProfile()) ?? defaultProfile();
  p.tier2.governmentIds = readKVFromDOM("govids-list", "Label", "Value");
  await saveProfile(p);
  await renderGovIds(p);
  flashStatus("govids-status");
}

async function renderBank(p: Profile): Promise<void> {
  const list = document.getElementById("bank-list") as HTMLDivElement;
  list.textContent = "";
  const items = p.tier2.bankDetails ?? [];
  (items.length ? items : [{ label: "", value: "" }]).forEach((it, i) =>
    list.append(kvCard(it, i, "Label", "Value"))
  );
  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No bank details added yet.";
    list.prepend(empty);
  }
}

async function saveBank(): Promise<void> {
  const p = (await getProfile()) ?? defaultProfile();
  p.tier2.bankDetails = readKVFromDOM("bank-list", "Label", "Value");
  await saveProfile(p);
  await renderBank(p);
  flashStatus("bank-status");
}

// ---- Custom fields ----

function customCard(cf: CustomField, idx: number): HTMLDivElement {
  const card = document.createElement("div");
  card.className = "row-card";
  const grid = document.createElement("div");
  grid.className = "grid";

  const labelWrap = document.createElement("div");
  const labelLab = document.createElement("label");
  labelLab.className = "field";
  labelLab.textContent = "Question / label";
  const labelInp = document.createElement("input");
  labelInp.id = `cf-${idx}-label`;
  labelInp.value = cf.label;
  labelInp.dataset.path = "label";
  labelWrap.append(labelLab, labelInp);

  const valueWrap = document.createElement("div");
  const valueLab = document.createElement("label");
  valueLab.className = "field";
  valueLab.textContent = "Answer";
  const valueInp = document.createElement("input");
  valueInp.id = `cf-${idx}-value`;
  valueInp.value = cf.value;
  valueInp.dataset.path = "value";
  valueWrap.append(valueLab, valueInp);

  const tierWrap = document.createElement("div");
  const tierLab = document.createElement("label");
  tierLab.className = "field";
  tierLab.textContent = "Privacy";
  const tierSel = document.createElement("select");
  tierSel.id = `cf-${idx}-tier`;
  tierSel.dataset.path = "tier";
  const optShared = document.createElement("option");
  optShared.value = "1";
  optShared.textContent = "Shared with AI";
  const optPrivate = document.createElement("option");
  optPrivate.value = "2";
  optPrivate.textContent = "Private (never sent to the AI)";
  tierSel.append(optShared, optPrivate);
  tierSel.value = String(cf.tier);
  tierWrap.append(tierLab, tierSel);

  const aliasesWrap = document.createElement("div");
  const aliasesLab = document.createElement("label");
  aliasesLab.className = "field";
  aliasesLab.textContent = "Alias words (comma-separated)";
  const aliasesInp = document.createElement("input");
  aliasesInp.id = `cf-${idx}-aliases`;
  aliasesInp.value = (cf.aliases ?? []).join(", ");
  aliasesInp.dataset.path = "aliases";
  aliasesWrap.append(aliasesLab, aliasesInp);

  const delWrap = document.createElement("div");
  const del = document.createElement("button");
  del.className = "small danger";
  del.textContent = "Remove";
  del.addEventListener("click", () => card.remove());
  delWrap.append(del);

  grid.append(labelWrap, valueWrap, tierWrap, aliasesWrap, delWrap);
  card.append(grid);
  return card;
}

async function renderCustom(p: Profile): Promise<void> {
  const list = document.getElementById("custom-list") as HTMLDivElement;
  list.textContent = "";
  const items = p.customFields;
  if (!items.length) {
    list.append(
      customCard({ id: "new", label: "", value: "", tier: 2, aliases: [] }, 0)
    );
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No custom answers yet.";
    list.prepend(empty);
  } else {
    items.forEach((cf, i) => list.append(customCard(cf, i)));
  }
}

function readCustomFromDOM(p: Profile): void {
  const list = document.getElementById("custom-list") as HTMLDivElement;
  const cards = Array.from(list.querySelectorAll(".row-card"));
  p.customFields = cards
    .map((card) => {
      const text = (path: string) => (card.querySelector<HTMLInputElement>(`[data-path="${path}"]`)?.value ?? "").trim();
      const tier = Number((card.querySelector<HTMLSelectElement>("[data-path='tier']") as HTMLSelectElement)?.value ?? "2");
      const aliases = text("aliases").split(",").map((s) => s.trim()).filter(Boolean);
      const existing = (p.customFields ?? []).find((c) => c.label === text("label"));
      return {
        id: existing?.id ?? crypto.randomUUID(),
        label: text("label"),
        value: text("value"),
        tier: (tier === 1 ? 1 : 2) as 1 | 2,
        aliases,
      } as CustomField;
    })
    .filter((cf) => cf.label || cf.value);
}

async function saveCustom(): Promise<void> {
  const p = (await getProfile()) ?? defaultProfile();
  readCustomFromDOM(p);
  await saveProfile(p);
  await renderCustom(p);
  flashStatus("custom-status");
}

// ============================================================
// Confirmations
// ============================================================

async function loadConfirms(p: Profile): Promise<void> {
  const list = p.fieldConfirmationRequired ?? [];
  setChecked("cf-gender", list.includes("gender"));
  setChecked("cf-veteran", list.includes("veteranStatus"));
  setChecked("cf-disability", list.includes("disabilityStatus"));
}

async function saveConfirms(): Promise<void> {
  const p = (await getProfile()) ?? defaultProfile();
  p.fieldConfirmationRequired = [
    checkedOf("cf-gender") ? "gender" : null,
    checkedOf("cf-veteran") ? "veteranStatus" : null,
    checkedOf("cf-disability") ? "disabilityStatus" : null,
  ].filter(Boolean) as string[];
  await saveProfile(p);
  flashStatus("confirms-status");
}

// ============================================================
// Files
// ============================================================

async function renderFiles(): Promise<void> {
  const list = document.getElementById("file-list") as HTMLDivElement;
  list.textContent = "";
  const files = await getFiles();
  for (const f of files) {
    const row = document.createElement("div");
    row.className = "row-card";
    row.style.marginBottom = "14px";

    // Header line: label + meta + remove.
    const head = document.createElement("div");
    head.className = "row-head";
    const title = document.createElement("span");
    title.className = "row-title";
    title.textContent = `${f.label} — ${f.filename} (${(f.blob.size / 1024).toFixed(1)} KB)`;
    const del = document.createElement("button");
    del.className = "small danger";
    del.textContent = "Remove";
    del.addEventListener("click", async () => {
      await deleteFile(f.id);
      await renderFiles();
    });
    head.append(title, del);

    // Share-with-AI toggle.
    const shareWrap = document.createElement("div");
    const shareLabel = document.createElement("label");
    shareLabel.className = "check";
    const shareInp = document.createElement("input");
    shareInp.type = "checkbox";
    shareInp.checked = f.shareTextWithAI !== false;
    shareInp.addEventListener("change", async () => {
      const updated = { ...f, shareTextWithAI: shareInp.checked };
      await addFile(updated);
      const hint = document.getElementById(`file-share-hint-${f.id}`) as HTMLElement | null;
      if (hint) {
        hint.textContent = shareInp.checked
          ? "Shared with the AI to help answer experience & skills questions."
          : "Not shared with the AI — used only for file-upload fields.";
        hint.style.color = shareInp.checked ? "#1e7e34" : "#6b7280";
      }
    });
    shareLabel.append(shareInp, document.createTextNode(" Share the text of this document with the AI"));
    shareWrap.append(shareLabel);
    const shareHint = document.createElement("div");
    shareHint.className = "empty";
    shareHint.id = `file-share-hint-${f.id}`;
    shareHint.textContent = f.shareTextWithAI !== false
      ? "Shared with the AI to help answer experience & skills questions."
      : "Not shared with the AI — used only for file-upload fields.";
    shareWrap.append(shareHint);

    row.append(head, shareWrap);

    // Extracted text block.
    const hasText = !!(f.extractedText && f.extractedText.trim());
    const note = document.createElement("div");
    if (f.extractionWarning && !hasText) {
      note.className = "empty";
      note.style.color = "#92600a";
      note.textContent = f.extractionWarning;
    } else if (!hasText) {
      note.className = "empty";
      note.textContent = "No text extracted yet.";
    } else {
      note.className = "empty";
      note.textContent = `${f.extractedText!.length.toLocaleString()} characters extracted${f.extractedAt ? ` at ${new Date(f.extractedAt).toLocaleString()}` : ""}.`;
    }
    row.append(note);

    const textarea = document.createElement("textarea");
    textarea.id = `file-text-${f.id}`;
    textarea.rows = 8;
    textarea.value = f.extractedText ?? "";
    textarea.placeholder = "Paste or edit the text extracted from this document…";
    row.append(textarea);

    const actions = document.createElement("div");
    actions.className = "toolbar";

    const reextract = document.createElement("button");
    reextract.className = "small";
    reextract.textContent = "Re-extract from file";
    reextract.addEventListener("click", async () => {
      reextract.textContent = "Extracting…";
      reextract.disabled = true;
      const res = await extractTextFromFile(f.blob);
      reextract.disabled = false;
      reextract.textContent = "Re-extract from file";
      if (res.ok) {
        textarea.value = res.text;
      } else {
        flashStatus("file-status", res.warning, "#92600a");
      }
    });
    actions.append(reextract);

    const save = document.createElement("button");
    save.className = "small primary";
    save.textContent = "Save text";
    save.addEventListener("click", async () => {
      const text = textarea.value.trim();
      const updated = {
        ...f,
        extractedText: text,
        extractedAt: text ? Date.now() : undefined,
        extractionWarning: text ? undefined : f.extractionWarning,
      };
      await addFile(updated);
      await renderFiles();
      flashStatus("file-status", "Document text saved.");
    });
    actions.append(save);

    row.append(actions);
    list.append(row);
  }
  if (!files.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No documents stored yet.";
    list.append(empty);
  }
}

// ============================================================
// Company history
// ============================================================

async function renderCompanies(): Promise<void> {
  const list = document.getElementById("company-list") as HTMLDivElement;
  list.textContent = "";
  const entries = (await getAllCompanyHistory()).sort((a, b) => a.companyName.localeCompare(b.companyName));
  for (const e of entries) {
    const row = document.createElement("div");
    row.className = "row-card";
    row.style.marginBottom = "8px";
    const left = document.createElement("span");
    left.textContent = e.companyName.charAt(0).toUpperCase() + e.companyName.slice(1) +
      (e.hasWorkedThere ? " — worked here" : " — not worked here") + (e.note ? ` (${e.note})` : "");
    const del = document.createElement("button");
    del.className = "small danger";
    del.textContent = "Remove";
    del.addEventListener("click", async () => {
      await deleteCompanyHistory(e.companyName);
      await renderCompanies();
    });
    const right = document.createElement("div");
    right.style.display = "flex";
    right.style.alignItems = "center";
    right.style.gap = "10px";
    right.append(left, del);
    row.append(right);
    list.append(row);
  }
  if (!entries.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No companies recorded yet.";
    list.append(empty);
  }
}

async function saveCompany(): Promise<void> {
  const name = valueOf("company-name");
  if (!name) return;
  await saveCompanyHistory({
    companyName: name,
    hasWorkedThere: checkedOf("company-worked"),
    note: valueOf("company-note") || undefined,
    updatedAt: Date.now(),
  });
  setValue("company-name", "");
  setValue("company-note", "");
  flashStatus("company-status");
  await renderCompanies();
}

// ============================================================
// Corrections
// ============================================================

async function renderCorrections(): Promise<void> {
  const list = document.getElementById("correction-list") as HTMLDivElement;
  list.textContent = "";
  const entries = (await getAllCorrections()).sort((a, b) => b.timestamp - a.timestamp);
  for (const e of entries) {
    const row = document.createElement("div");
    row.className = "row-card";
    row.style.marginBottom = "8px";
    const left = document.createElement("span");
    left.textContent = `${e.domain} — "${e.fieldLabelRaw}" → "${e.correctedValue}"`;
    const del = document.createElement("button");
    del.className = "small danger";
    del.textContent = "Forget";
    del.addEventListener("click", async () => {
      await deleteCorrection(e.id);
      await renderCorrections();
    });
    const right = document.createElement("div");
    right.style.display = "flex";
    right.style.alignItems = "center";
    right.style.gap = "10px";
    right.append(left, del);
    row.append(right);
    list.append(row);
  }
  if (!entries.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No corrections learned yet.";
    list.append(empty);
  }
}

// ============================================================
// Init
// ============================================================

document.addEventListener("DOMContentLoaded", async () => {
  const [settings, profile] = await Promise.all([getSettings(), getProfile()]);
  const p = profile ?? defaultProfile();

  await Promise.all([
    loadLLMSettings(),
    loadPersonal(p),
    loadAddress(p),
    loadCompensation(p),
    loadWorkAuth(p),
    loadLinks(p),
    renderEducation(p),
    renderExperience(p),
    renderGovIds(p),
    renderBank(p),
    renderCustom(p),
    loadConfirms(p),
    renderFiles(),
    renderCompanies(),
    renderCorrections(),
  ]);

  document.getElementById("save-llm")?.addEventListener("click", () => saveLLMSettings());
  document.getElementById("test-conn")?.addEventListener("click", async () => {
    await runTestConnection(readLLMSettings((await getSettings()) ?? defaultSettings()));
  });
  for (const id of ["autofill-hi", "threshold"]) {
    (document.getElementById(id) as HTMLInputElement)?.addEventListener("change", () => saveLLMSettings());
  }

  document.getElementById("save-personal")?.addEventListener("click", () => savePersonal());
  document.getElementById("save-address")?.addEventListener("click", () => saveAddress());
  document.getElementById("save-compensation")?.addEventListener("click", () => saveCompensation());
  document.getElementById("save-work-auth")?.addEventListener("click", () => saveWorkAuth());
  document.getElementById("save-links")?.addEventListener("click", () => saveLinks());
  document.getElementById("save-confirms")?.addEventListener("click", () => saveConfirms());

  // Add/remove helpers for list sections.
  (document.getElementById("add-education") as HTMLButtonElement)?.addEventListener("click", () => {
    const list = document.getElementById("education-list") as HTMLDivElement;
    list.querySelectorAll(".empty").forEach((n) => n.remove());
    list.append(educationCard(emptyEducation(), list.querySelectorAll(".row-card").length));
  });
  (document.getElementById("add-experience") as HTMLButtonElement)?.addEventListener("click", () => {
    const list = document.getElementById("experience-list") as HTMLDivElement;
    list.querySelectorAll(".empty").forEach((n) => n.remove());
    list.append(experienceCard(emptyExperience(), list.querySelectorAll(".row-card").length));
  });
  (document.getElementById("add-govid") as HTMLButtonElement)?.addEventListener("click", () => {
    const list = document.getElementById("govids-list") as HTMLDivElement;
    list.querySelectorAll(".empty").forEach((n) => n.remove());
    list.append(kvCard({ label: "", value: "" }, list.querySelectorAll(".row-card").length, "Label", "Value"));
  });
  (document.getElementById("add-bank") as HTMLButtonElement)?.addEventListener("click", () => {
    const list = document.getElementById("bank-list") as HTMLDivElement;
    list.querySelectorAll(".empty").forEach((n) => n.remove());
    list.append(kvCard({ label: "", value: "" }, list.querySelectorAll(".row-card").length, "Label", "Value"));
  });
  (document.getElementById("add-custom") as HTMLButtonElement)?.addEventListener("click", () => {
    const list = document.getElementById("custom-list") as HTMLDivElement;
    list.querySelectorAll(".empty").forEach((n) => n.remove());
    list.append(
      customCard({ id: "new", label: "", value: "", tier: 2, aliases: [] }, list.querySelectorAll(".row-card").length)
    );
  });

  // Save buttons for list sections.
  document.getElementById("save-education")?.addEventListener("click", () => saveEducation());
  document.getElementById("save-experience")?.addEventListener("click", () => saveExperience());
  document.getElementById("save-govids")?.addEventListener("click", () => saveGovIds());
  document.getElementById("save-bank")?.addEventListener("click", () => saveBank());
  document.getElementById("save-custom")?.addEventListener("click", () => saveCustom());

  document.getElementById("company-save")?.addEventListener("click", () => saveCompany());

  (document.getElementById("file-add") as HTMLButtonElement)?.addEventListener("click", async () => {
    const label = valueOf("file-label");
    const input = document.getElementById("file-pick") as HTMLInputElement;
    const picked = input.files?.[0];
    if (!label || !picked) {
      flashStatus("file-status", "Provide both a label and a file.", "#b71c1c");
      return;
    }
    const button = document.getElementById("file-add") as HTMLButtonElement;
    const previous = button.textContent;
    button.disabled = true;
    button.textContent = "Extracting text…";
    flashStatus("file-status", "Reading the document and extracting text…", "#555");
    const res = await extractTextFromFile(picked);
    const stored: StoredFile = {
      id: crypto.randomUUID(),
      label,
      filename: picked.name,
      mimeType: picked.type || "application/octet-stream",
      blob: picked,
      updatedAt: Date.now(),
      shareTextWithAI: true,
      extractedText: res.ok ? res.text : undefined,
      extractedAt: res.ok ? Date.now() : undefined,
      extractionWarning: res.ok ? undefined : res.warning,
    };
    await addFile(stored);
    setValue("file-label", "");
    input.value = "";
    button.disabled = false;
    button.textContent = previous;
    flashStatus(
      "file-status",
      res.ok ? "Saved. Text extracted — you can review or edit it below." : `Saved. ${res.warning}`,
      res.ok ? "#1e7e34" : "#92600a"
    );
    await renderFiles();
  });
});
