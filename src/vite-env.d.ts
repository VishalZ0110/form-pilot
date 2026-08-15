/// <reference types="vite/client" />

declare module "mammoth/mammoth.browser.js" {
  const mammoth: {
    extractRawText: (input: { buffer: ArrayBuffer }) => Promise<{ value: string; messages: unknown[] }>;
    convertToHtml: (input: { buffer: ArrayBuffer }) => Promise<{ value: string; messages: unknown[] }>;
  };
  export default mammoth;
}
