// All shared interfaces from the spec (§4 and §6.3).

export interface EducationEntry {
  degree: string;
  field: string;
  institution: string;
  startYear: string;
  endYear: string;
  gpa?: string;
}

export interface ExperienceEntry {
  company: string;
  title: string;
  startDate: string;
  endDate: string;
  current: boolean;
  description: string;
}

export interface Tier1 {
  location: { country: string; state: string; city: string };
  education: EducationEntry[];
  experience: ExperienceEntry[];
  workAuth: { category: string; details?: string };
  noticePeriod: string;
  lastWorkingDay: string;
  links: {
    linkedin?: string;
    github?: string;
    portfolio?: string;
    website?: string;
    other?: Array<{ label: string; url: string }>;
  };
  gender: string;
  veteranStatus: string;
  disabilityStatus: string;
}

export interface Tier2 {
  firstName: string;
  lastName: string;
  middleName?: string;
  fullName: string;
  email: string;
  phone: string;
  currentCTC: string;
  expectedCTC: string;
  address: {
    line1: string;
    line2?: string;
    city: string;
    state: string;
    zip: string;
    country: string;
  };
  governmentIds: Array<{ label: string; value: string }>;
  bankDetails?: Array<{ label: string; value: string }>;
}

export interface CustomField {
  id: string;
  label: string;
  value: string;
  tier: 1 | 2;
  aliases: string[];
}

export interface Profile {
  id: "main";
  tier1: Tier1;
  tier2: Tier2;
  customFields: CustomField[];
  fieldConfirmationRequired: string[];
}

export interface StoredFile {
  id: string;
  label: string;
  filename: string;
  mimeType: string;
  blob: Blob;
  updatedAt: number;
  // Text extracted from the document (resume, cover letter, …) so it can be
  // used to answer "experience with X" style questions. Filled at upload time
  // and editable by the user.
  extractedText?: string;
  extractedAt?: number;
  // Set when extraction failed or produced no text (e.g. scanned PDF).
  extractionWarning?: string;
  // When true, extractedText is included in the LLM prompt. Defaults to true.
  // Users can turn it off to keep a document's text out of the AI context.
  shareTextWithAI?: boolean;
}

export interface Correction {
  id: string;
  domain: string;
  fieldSignatureHash: string;
  fieldLabelRaw: string;
  correctedValue: string;
  profileKeyUsed?: string;
  timestamp: number;
}

export interface CompanyHistoryEntry {
  companyName: string; // lowercased for matching
  hasWorkedThere: boolean;
  note?: string;
  updatedAt: number;
}

export interface LLMSettings {
  baseUrl: string;
  apiKey: string;
  modelId: string;
  // Per-request timeout in ms. Optional on older stored settings; the client
  // falls back to a 120s default when absent.
  timeoutMs?: number;
}

export interface ConnectionTestResult {
  success: boolean;
  message: string;
  timestamp: number;
  latencyMs?: number;
}

export interface Settings {
  id: "main";
  llm: LLMSettings;
  lastConnectionTest?: ConnectionTestResult;
  fillBehavior: {
    autoFillHighConfidence: boolean;
    confidenceThreshold: number; // 0-1
  };
}

// Field descriptor sent to background/LLM (§6.3).
export type FieldType =
  | "text"
  | "email"
  | "tel"
  | "number"
  | "date"
  | "url"
  | "textarea"
  | "select"
  | "radio"
  | "checkbox"
  | "file"
  | "custom-dropdown"
  | "contenteditable";

export interface ExtractedField {
  fieldId: string;
  type: FieldType;
  labelText: string;
  placeholder?: string;
  options?: string[];
  currentValue?: string;
  required?: boolean;
  frameId?: number;
  domPath: string;
  // Not sent to the LLM, kept for the content script / filler.
  fieldSignatureHash?: string;
}

export type Confidence = "high" | "medium" | "low";

export interface LLMFieldResult {
  fieldId: string;
  value: string | null;
  confidence: Confidence;
  reasoning?: string;
}

export interface LLMResponse {
  fields: LLMFieldResult[];
}

export interface FieldProposal {
  fieldId: string;
  labelText: string;
  type: FieldType;
  value: string | null; // resolved real value (tier2 tokens already substituted)
  confidence: Confidence;
  reasoning?: string;
  source: "llm" | "correction";
  requiresConfirmation: boolean;
  preChecked: boolean;
}

export interface FillProposal {
  fields: FieldProposal[];
  domain: string;
  timestamp: number;
}

// ---- Message protocol between content scripts and background ----

export type ContentToBgMessage =
  | { type: "EXTRACTED_FIELDS"; fields: ExtractedField[]; pageContext: PageContext }
  | { type: "GET_FILE_BLOB"; label: string }
  | { type: "GET_FILE_LABELS" }
  | { type: "SAVE_CORRECTION"; correction: Omit<Correction, "id" | "timestamp"> }
  | { type: "GET_SETTINGS" };

export interface PageContext {
  domain: string;
  pageTitle: string;
  jobLocation?: string;
  companyName?: string;
}

export type BgToContentMessage =
  | { type: "FILL_PROPOSAL"; proposal: FillProposal }
  | { type: "FILE_BLOB"; label: string; file: StoredFile | null }
  | { type: "FILE_LABELS"; labels: string[] }
  | { type: "GET_SETTINGS_OK"; settings: Settings }
  | { type: "ERROR"; message: string };
