import * as XLSX from "xlsx";
import type { Lot } from "./planner";

export type CatalogueFormatId = "coronga" | "felix" | "trigger-vale";

export interface CatalogueFormat {
  id: CatalogueFormatId;
  sellerName: string;
  saleName: string;
  breed: string;
  saleDate: string;
  sheetName: string;
  headerRow: number;
  animalHeader: string;
  notesHeader: string | null;
  breedHeader: string | null;
  requiredHeaders: string[];
  optionalHeaders: string[];
  sourceUrl: string;
  sourcePage: string;
}

export const CATALOGUE_FORMATS: Record<CatalogueFormatId, CatalogueFormat> = {
  coronga: {
    id: "coronga",
    sellerName: "Coronga",
    saleName: "Coronga White Suffolks",
    breed: "White Suffolk",
    saleDate: "2 September 2026",
    sheetName: "Sale Catalogue",
    headerRow: 1,
    animalHeader: "NAME",
    notesHeader: "COMMENTS",
    breedHeader: null,
    requiredHeaders: ["LOT", "SIRE", "TCP", "PWT"],
    optionalHeaders: ["NAME", "COMMENTS"],
    sourceUrl:
      "https://img1.wsimg.com/blobby/go/b3086797-3a00-46e9-8e03-2a2d7173d977/downloads/51c7711e-a2dd-4456-9c9a-e13f0f50aebd/Auctions%20Plus%20Catalogue%20Update%202%20Sep%202026%20Exc.xlsx?ver=1789973041804",
    sourcePage: "https://coronga.com/ram-catalogue-2026",
  },
  felix: {
    id: "felix",
    sellerName: "Felix Rams",
    saleName: "Felix Rams",
    breed: "White Suffolk",
    saleDate: "September 2026",
    sheetName: "Catalogue",
    headerRow: 3,
    animalHeader: "ANIMAL",
    notesHeader: null,
    breedHeader: "BREED",
    requiredHeaders: ["BREED", "LOT", "SIRE", "TCP", "PWT"],
    optionalHeaders: ["ANIMAL"],
    sourceUrl:
      "https://felixrams.com.au/wp-content/uploads/2026/09/2026-Felix-Rams-Ram-Sale-Catalogue-with-APDA-reg-videos.xlsx",
    sourcePage: "https://felixrams.com.au/",
  },
  "trigger-vale": {
    id: "trigger-vale",
    sellerName: "Trigger Vale",
    saleName: "Trigger Vale White Suffolk",
    breed: "White Suffolk",
    saleDate: "4 September 2026",
    sheetName: "Auction Team",
    headerRow: 6,
    animalHeader: "TAG",
    notesHeader: "NOTES",
    breedHeader: null,
    requiredHeaders: ["LOT", "SIRE", "TCP", "PWT"],
    optionalHeaders: ["TAG", "NOTES"],
    sourceUrl:
      "https://triggervale.com.au/downloads/trigger-vale-2026-white-suffolk-catalogue.xlsx",
    sourcePage: "https://triggervale.com.au/sale",
  },
};

export const SUPPORTED_BREED_CODE = "WS";

export type ImportErrorCode =
  | "unreadable"
  | "unsupported-layout"
  | "missing-headers"
  | "duplicate-headers"
  | "duplicate-lots"
  | "no-lots";

export class CatalogueImportError extends Error {
  readonly code: ImportErrorCode;
  readonly details: string[];

  constructor(code: ImportErrorCode, message: string, details: string[] = []) {
    super(message);
    this.name = "CatalogueImportError";
    this.code = code;
    this.details = details;
  }
}

export interface UnusableLot {
  lotId: string;
  reasons: string[];
}

export interface ImportSummary {
  formatId: CatalogueFormatId;
  saleName: string;
  breed: string;
  saleDate: string;
  sourceFilename: string;
  importedAt: string;
  identifiableLots: number;
  withdrawnLots: string[];
  lotCount: number;
  activeLots: number;
  otherBreedRows: number;
  otherBreeds: string[];
  skippedRows: number;
  unusableLots: UnusableLot[];
}

export interface ImportResult {
  format: CatalogueFormat;
  lots: Lot[];
  summary: ImportSummary;
}

interface RawRow {
  excelRow: number;
  values: unknown[];
}

function asText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    return Number.isInteger(value) ? String(value) : String(value);
  }
  if (typeof value === "boolean") return String(value);
  if (value instanceof Date) return value.toISOString();
  const text = String(value).trim();
  return text === "" ? null : text;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function isLotIdentifier(value: string | null): value is string {
  return value !== null && /^\d+[A-Za-z]?$/.test(value);
}

function normaliseHeader(value: unknown): string | null {
  const text = asText(value);
  return text === null ? null : text.replace(/\s+/g, " ").toUpperCase();
}

function formatList(items: string[]): string {
  if (items.length <= 1) return items.join("");
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function readRows(sheet: XLSX.WorkSheet): RawRow[] {
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: true,
    defval: null,
    blankrows: true,
  });
  return matrix.map((values, index) => ({
    excelRow: index + 1,
    values: values ?? [],
  }));
}

function headerMap(row: RawRow): Map<string, number> {
  const map = new Map<string, number>();
  row.values.forEach((value, column) => {
    const header = normaliseHeader(value);
    if (header === null) return;
    if (!map.has(header)) map.set(header, column);
  });
  return map;
}

export function importCatalogue(
  data: ArrayBuffer | Uint8Array,
  sourceFilename = "catalogue.xlsx",
  importedAt = new Date().toISOString(),
): ImportResult {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(data, { type: "array", cellDates: false });
  } catch (error) {
    throw new CatalogueImportError(
      "unreadable",
      "This file could not be read as an Excel workbook.",
      [error instanceof Error ? error.message : String(error)],
    );
  }

  const sheetsByLowerName = new Map(
    workbook.SheetNames.map((name) => [name.trim().toLowerCase(), name]),
  );
  const format = Object.values(CATALOGUE_FORMATS).find((candidate) =>
    sheetsByLowerName.has(candidate.sheetName.toLowerCase()),
  );
  if (!format) {
    throw new CatalogueImportError(
      "unsupported-layout",
      "This workbook layout is not supported. Upload a Coronga, Felix Rams or Trigger Vale sale catalogue XLSX.",
      [
        `Supported worksheets: "Sale Catalogue" (Coronga), "Catalogue" (Felix) or "Auction Team" (Trigger Vale).`,
      ],
    );
  }

  const sheetName = sheetsByLowerName.get(format.sheetName.toLowerCase())!;
  const sheet = workbook.Sheets[sheetName];
  const rows = readRows(sheet);
  const headerRow = rows[format.headerRow - 1];
  if (!headerRow) {
    throw new CatalogueImportError(
      "missing-headers",
      `The ${format.saleName} layout needs a header row at Excel row ${format.headerRow}.`,
    );
  }

  const headers = headerMap(headerRow);
  const seenHeaders = new Set<string>();
  const duplicateHeaders: string[] = [];
  headerRow.values.forEach((value) => {
    const header = normaliseHeader(value);
    if (header === null) return;
    if (seenHeaders.has(header) && !duplicateHeaders.includes(header)) {
      duplicateHeaders.push(header);
    }
    seenHeaders.add(header);
  });
  if (duplicateHeaders.length > 0) {
    throw new CatalogueImportError(
      "duplicate-headers",
      `The workbook has duplicate column headings: ${formatList(duplicateHeaders)}.`,
      ["Rename the duplicate columns and upload again."],
    );
  }

  const missingHeaders = format.requiredHeaders.filter(
    (header) => !headers.has(header),
  );
  if (missingHeaders.length > 0) {
    throw new CatalogueImportError(
      "missing-headers",
      `The ${format.saleName} layout is missing required column ${missingHeaders.length === 1 ? "heading" : "headings"}: ${formatList(missingHeaders)}.`,
      [
        `Expected header row ${format.headerRow} on the "${format.sheetName}" worksheet.`,
        `Required headings: ${format.requiredHeaders.join(", ")}.`,
      ],
    );
  }

  let identifiableLots = 0;
  let skippedRows = 0;
  let otherBreedRows = 0;
  let position = 0;
  const lots: Lot[] = [];
  const withdrawnLots: string[] = [];
  const otherBreeds = new Set<string>();
  const unusableLots: UnusableLot[] = [];
  const lotIdsByKey = new Map<string, string[]>();

  for (const row of rows.slice(format.headerRow)) {
    const get = (header: string): unknown => {
      const column = headers.get(header);
      return column === undefined ? null : row.values[column];
    };

    const lotId = asText(get("LOT"));
    if (!isLotIdentifier(lotId)) {
      skippedRows += 1;
      continue;
    }

    if (format.breedHeader !== null) {
      const breed = asText(get(format.breedHeader))?.toUpperCase() ?? null;
      if (breed !== SUPPORTED_BREED_CODE) {
        if (breed !== null) otherBreeds.add(breed);
        otherBreedRows += 1;
        continue;
      }
    }

    identifiableLots += 1;
    const key = lotId.trim();
    const rowsForId = lotIdsByKey.get(key) ?? [];
    rowsForId.push(`Excel row ${row.excelRow}`);
    lotIdsByKey.set(key, rowsForId);

    const notes = format.notesHeader ? asText(get(format.notesHeader)) : null;
    if (notes !== null && /withdrawn/i.test(notes)) {
      withdrawnLots.push(key);
      continue;
    }

    position += 1;
    const animalId = asText(get(format.animalHeader));
    const sire = asText(get("SIRE"));
    const tcp = asNumber(get("TCP"));
    const pwt = asNumber(get("PWT"));
    const lot: Lot = {
      id: key,
      animalId,
      sire,
      tcp,
      pwt,
      position,
    };
    lots.push(lot);

    const reasons: string[] = [];
    if (tcp === null) reasons.push("TCP is missing or not a number");
    if (pwt === null) reasons.push("PWT is missing or not a number");
    if (sire === null) reasons.push("sire is missing");
    if (reasons.length > 0) {
      unusableLots.push({ lotId: key, reasons });
    }
  }

  const duplicateLots = [...lotIdsByKey.entries()]
    .filter(([, rowsForId]) => rowsForId.length > 1)
    .map(([lotId, rowsForId]) => `${lotId} (${rowsForId.join(", ")})`)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  if (duplicateLots.length > 0) {
    throw new CatalogueImportError(
      "duplicate-lots",
      `The workbook contains duplicate lot numbers: ${duplicateLots.join("; ")}. Nothing was imported.`,
      [
        "Each lot number must be unique. Fix the workbook and upload it again.",
      ],
    );
  }

  if (identifiableLots === 0) {
    throw new CatalogueImportError(
      "no-lots",
      `No ${format.saleName} lots were found below the header row.`,
      [
        "Check the worksheet and header row, then upload the original seller workbook.",
      ],
    );
  }

  const activeLots = lots.filter((lot) => lot.tcp !== null).length;
  const summary: ImportSummary = {
    formatId: format.id,
    saleName: format.saleName,
    breed: format.breed,
    saleDate: format.saleDate,
    sourceFilename,
    importedAt,
    identifiableLots,
    withdrawnLots,
    lotCount: lots.length,
    activeLots,
    otherBreedRows,
    otherBreeds: [...otherBreeds].sort(),
    skippedRows,
    unusableLots,
  };

  return { format, lots, summary };
}

export function describeImportFailure(error: unknown): string[] {
  if (error instanceof CatalogueImportError) {
    return [error.message, ...error.details];
  }
  if (error instanceof Error) return [error.message];
  return ["The catalogue could not be imported."];
}
