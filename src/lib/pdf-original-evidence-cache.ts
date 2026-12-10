/**
 * Short-lived local recovery for an ORIGINAL CRM review PDF while a Brochure
 * remains unapproved. PDF bytes are NOT stored in itineraries/localStorage,
 * submitted as approval, or used as authority for published pricing.
 *
 * The server independently verifies SHA-256 and retains a private original
 * before pricing is considered Ready for Review. This cache is only a UX
 * convenience so a browser refresh does not require uploading the same PDF.
 */
const DB_NAME = "crm-reviewed-original-pdf-cache";
const STORE = "originals";
const CACHE_VERSION = 1;
const MAX_PDF_BYTES = 15 * 1024 * 1024;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

type Evidence = {
  identity: string;
  file: Blob;
  filename: string;
  savedAt: number;
};

const isIdentity = (identity: unknown): identity is string =>
  typeof identity === "string" &&
  identity.startsWith("crm-pdf-review:") && identity.length < 250;

// Browser IndexedDB is scoped to the current origin. Further isolate a
// saved PDF by its authenticated CRM user so another employee using the same
// workstation cannot silently reuse the previous employee's original.
const scopedKey = (identity: string, employeeId?: string): string => {
  if (!isIdentity(identity) || !employeeId?.trim() || employeeId.length > 200)
    throw new Error("Authenticated CRM user and original PDF quotation identity are required.");
  return employeeId.trim() + "::" + identity;
};

const validPdf = (pdf: Blob): boolean =>
  pdf.size >= 100 && pdf.size <= MAX_PDF_BYTES &&
  (!pdf.type || pdf.type === "application/pdf");

function openCache(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined")
    return Promise.reject(new Error("Browser evidence storage is unavailable."));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, CACHE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE))
        database.createObjectStore(STORE, { keyPath: "identity" });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error || new Error("Cannot open PDF evidence cache."));
    request.onblocked = () => reject(new Error("Close other CRM tabs to update PDF evidence cache."));
  });
}

async function transaction<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openCache();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = operation(tx.objectStore(STORE));
      let result: T;
      request.onsuccess = () => { result = request.result; };
      request.onerror = () => reject(request.error || new Error("PDF evidence storage request failed."));
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error || new Error("PDF evidence storage transaction failed."));
      tx.onabort = () => reject(tx.error || new Error("PDF evidence storage transaction aborted."));
    });
  } finally {
    db.close();
  }
}

/** Cache the PDF for this same browser only; never save raw bytes in the itinerary JSON. */
export async function cacheOriginalReviewPdf(identity: string, pdf: File, employeeId?: string): Promise<void> {
  const key = scopedKey(identity, employeeId);
  if (!validPdf(pdf))
    throw new Error("Original Brochure PDF must be under 15 MB and have a verified quotation identity.");
  const entry: Evidence = {
    identity: key,
    file: pdf,
    filename: pdf.name || "Original_Brochure.pdf",
    savedAt: Date.now(),
  };
  await transaction<IDBValidKey>("readwrite", (store) => store.put(entry));
}

/** Read-only retrieval; caller MUST parse and compare the PDF to the current itinerary. */
export async function loadOriginalReviewPdf(identity: string, employeeId?: string): Promise<File | undefined> {
  if (!isIdentity(identity) || !employeeId) return undefined;
  const key = scopedKey(identity, employeeId);
  const entry = await transaction<Evidence | undefined>("readonly", (store) => store.get(key));
  if (!entry) return undefined;
  if (!validPdf(entry.file) || !Number.isFinite(entry.savedAt) ||
      Date.now() - entry.savedAt > SEVEN_DAYS_MS || entry.savedAt > Date.now() + 60_000) {
    await removeOriginalReviewPdf(identity, employeeId);
    return undefined;
  }
  return new File([entry.file], entry.filename || "Original_Brochure.pdf", {
    type: "application/pdf",
    lastModified: entry.savedAt,
  });
}

/** Purge sensitive local original bytes after server confirms private retention. */
export async function removeOriginalReviewPdf(identity: string, employeeId?: string): Promise<void> {
  if (!isIdentity(identity) || !employeeId) return;
  const key = scopedKey(identity, employeeId);
  await transaction<undefined>("readwrite", (store) => store.delete(key));
}
