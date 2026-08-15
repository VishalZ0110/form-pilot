// Text extraction for stored documents (resumes, cover letters, …).
// Supports: .txt, .md, .html/.htm, .docx (via mammoth), .pdf (via pdfjs-dist).
// The resulting text is stored on the StoredFile so it can be included in the
// LLM prompt (or kept local if the user opts out) and edited in the options
// page.

import * as pdfjs from "pdfjs-dist";
import mammoth from "mammoth/mammoth.browser.js";
// Bundle the worker so the extension can run fully offline / no host needed.
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.mjs?url";

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type ExtractResult =
  | { ok: true; text: string }
  | { ok: false; warning: string };

const MAX_CHARS = 60_000; // hard cap on extracted text sent to the LLM

function normalize(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    // collapse runs of blank lines (keep at most one)
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_CHARS);
}

function detectKind(filename: string, mimeType: string): "text" | "html" | "docx" | "pdf" | "unknown" {
  const ext = (filename.split(".").pop() ?? "").toLowerCase();
  if (ext === "txt" || ext === "md" || ext === "text" || mimeType === "text/plain") return "text";
  if (ext === "html" || ext === "htm" || mimeType === "text/html") return "html";
  if (ext === "docx" || mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
    return "docx";
  if (ext === "pdf" || mimeType === "application/pdf") return "pdf";
  return "unknown";
}

function htmlToText(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  // Remove obvious non-content.
  doc.querySelectorAll("script,style,noscript,head,iframe").forEach((el) => el.remove());
  const body = doc.body;
  if (!body) return "";
  // Serialize with newlines between block-ish elements for readable output.
  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return (node.textContent ?? "").replace(/\s+/g, " ");
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const el = node as Element;
    const block = el.matches("p,div,li,tr,section,article,h1,h2,h3,h4,h5,h6,br,ul,ol,table,td,th,dt,dd,pre,blockquote");
    const inner = Array.from(el.childNodes).map(walk).join("");
    return block ? `\n${inner}\n` : inner;
  };
  return walk(body);
}

async function extractPdf(buffer: ArrayBuffer): Promise<string> {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer) }).promise;
  const parts: string[] = [];
  const total = doc.numPages;
  // Cap pages so a huge PDF doesn't produce gigabytes of text.
  const maxPages = Math.min(total, 40);
  for (let i = 1; i <= maxPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const line = content.items
      .map((it) => ("str" in it ? (it as { str: string }).str : ""))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (line) parts.push(line);
  }
  return parts.join("\n");
}

export async function extractTextFromFile(file: File | Blob): Promise<ExtractResult> {
  try {
    const kind = detectKind(file instanceof File ? file.name : "blob", file.type);
    if (kind === "unknown") {
      return { ok: false, warning: "Unrecognised file type — paste the text manually." };
    }

    if (kind === "text") {
      const text = normalize(await file.text());
      if (!text) return { ok: false, warning: "File appears to be empty." };
      return { ok: true, text };
    }

    if (kind === "html") {
      const raw = await file.text();
      const text = normalize(htmlToText(raw));
      if (!text) return { ok: false, warning: "No text found in HTML file." };
      return { ok: true, text };
    }

    if (kind === "docx") {
      const buf = await file.arrayBuffer();
      const result = await mammoth.extractRawText({ buffer: buf });
      const text = normalize(result.value);
      if (!text) return { ok: false, warning: "No text found in .docx." };
      return { ok: true, text };
    }

    if (kind === "pdf") {
      const buf = await file.arrayBuffer();
      const text = normalize(await extractPdf(buf));
      if (!text) {
        return {
          ok: false,
          warning:
            "No selectable text found (scanned or image-based PDF). Please paste the text manually.",
        };
      }
      return { ok: true, text };
    }

    return { ok: false, warning: "Unsupported file type." };
  } catch (e) {
    return { ok: false, warning: `Extraction failed: ${(e as Error).message}` };
  }
}
