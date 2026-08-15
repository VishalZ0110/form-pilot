import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type {
  Profile,
  StoredFile,
  Correction,
  CompanyHistoryEntry,
  Settings,
} from "../types";

const DB_NAME = "formpilot_db";
const DB_VERSION = 1;

interface FormPilotDB extends DBSchema {
  profile: {
    key: string;
    value: Profile;
  };
  files: {
    key: string;
    value: StoredFile;
  };
  corrections: {
    key: string;
    value: Correction;
    indexes: { domain: string; signature: string };
  };
  companyHistory: {
    key: string;
    value: CompanyHistoryEntry;
  };
  settings: {
    key: string;
    value: Settings;
  };
}

let dbPromise: Promise<IDBPDatabase<FormPilotDB>> | null = null;

export function getDB(): Promise<IDBPDatabase<FormPilotDB>> {
  if (!dbPromise) {
    dbPromise = openDB<FormPilotDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains("profile")) {
          db.createObjectStore("profile", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("files")) {
          db.createObjectStore("files", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("corrections")) {
          const store = db.createObjectStore("corrections", { keyPath: "id" });
          store.createIndex("domain", "domain");
          store.createIndex("signature", "fieldSignatureHash");
        }
        if (!db.objectStoreNames.contains("companyHistory")) {
          db.createObjectStore("companyHistory", { keyPath: "companyName" });
        }
        if (!db.objectStoreNames.contains("settings")) {
          db.createObjectStore("settings", { keyPath: "id" });
        }
      },
    });
  }
  return dbPromise;
}

// ---- profile ----

export async function getProfile(): Promise<Profile | undefined> {
  const db = await getDB();
  return db.get("profile", "main");
}

export async function saveProfile(profile: Profile): Promise<void> {
  const db = await getDB();
  await db.put("profile", profile);
}

// ---- files ----

export async function addFile(file: StoredFile): Promise<void> {
  const db = await getDB();
  await db.put("files", file);
}

export async function getFiles(): Promise<StoredFile[]> {
  const db = await getDB();
  return db.getAll("files");
}

export async function getFile(label: string): Promise<StoredFile | undefined> {
  const db = await getDB();
  const all = await db.getAll("files");
  return all.find((f) => f.label.toLowerCase() === label.toLowerCase());
}

export async function deleteFile(id: string): Promise<void> {
  const db = await getDB();
  await db.delete("files", id);
}

// ---- corrections ----

export async function getCorrectionsForDomain(domain: string): Promise<Correction[]> {
  const db = await getDB();
  return db.getAllFromIndex("corrections", "domain", domain);
}

export async function getCorrectionBySignature(
  domain: string,
  fieldSignatureHash: string
): Promise<Correction | undefined> {
  const db = await getDB();
  const all = await db.getAllFromIndex("corrections", "domain", domain);
  return all.find((c) => c.fieldSignatureHash === fieldSignatureHash);
}

export async function getAllCorrections(): Promise<Correction[]> {
  const db = await getDB();
  return db.getAll("corrections");
}

export async function saveCorrection(correction: Correction): Promise<void> {
  const db = await getDB();
  await db.put("corrections", correction);
}

export async function deleteCorrection(id: string): Promise<void> {
  const db = await getDB();
  await db.delete("corrections", id);
}

// ---- companyHistory ----

export async function getCompanyHistory(name: string): Promise<CompanyHistoryEntry | undefined> {
  const db = await getDB();
  return db.get("companyHistory", name.toLowerCase());
}

export async function getAllCompanyHistory(): Promise<CompanyHistoryEntry[]> {
  const db = await getDB();
  return db.getAll("companyHistory");
}

export async function saveCompanyHistory(entry: CompanyHistoryEntry): Promise<void> {
  const db = await getDB();
  await db.put("companyHistory", { ...entry, companyName: entry.companyName.toLowerCase() });
}

export async function deleteCompanyHistory(name: string): Promise<void> {
  const db = await getDB();
  await db.delete("companyHistory", name.toLowerCase());
}

// ---- settings ----

export async function getSettings(): Promise<Settings | undefined> {
  const db = await getDB();
  return db.get("settings", "main");
}

export async function saveSettings(settings: Settings): Promise<void> {
  const db = await getDB();
  await db.put("settings", settings);
}

// ---- defaults ----

export function defaultProfile(): Profile {
  return {
    id: "main",
    tier1: {
      location: { country: "", state: "", city: "" },
      education: [],
      experience: [],
      workAuth: { category: "citizen" },
      noticePeriod: "",
      lastWorkingDay: "",
      links: {},
      gender: "Prefer not to answer",
      veteranStatus: "No",
      disabilityStatus: "No",
    },
    tier2: {
      firstName: "",
      lastName: "",
      fullName: "",
      email: "",
      phone: "",
      currentCTC: "",
      expectedCTC: "",
      address: { line1: "", city: "", state: "", zip: "", country: "" },
      governmentIds: [],
      bankDetails: [],
    },
    customFields: [],
    fieldConfirmationRequired: ["gender", "veteranStatus", "disabilityStatus"],
  };
}

export function defaultSettings(): Settings {
  return {
    id: "main",
    llm: { baseUrl: "https://api.openai.com/v1", apiKey: "", modelId: "", timeoutMs: 120000 },
    fillBehavior: { autoFillHighConfidence: true, confidenceThreshold: 0.7 },
  };
}
