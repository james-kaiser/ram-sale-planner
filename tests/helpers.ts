import * as XLSX from "xlsx";

export function workbookBytes(
  rows: unknown[][],
  sheetName: string,
): Uint8Array {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(workbook, sheet, sheetName);
  return new Uint8Array(
    XLSX.write(workbook, { type: "array", bookType: "xlsx" }),
  );
}

export function corongaRows(rows: unknown[][]): Uint8Array {
  return workbookBytes(
    [
      ["LOT", "NAME", "SIRE", "TCP", "PWT", "COMMENTS"],
      ...rows,
    ],
    "Sale Catalogue",
  );
}
