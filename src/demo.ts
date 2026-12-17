import * as XLSX from "xlsx";

// Use the same workbook importer as real sales, with entirely fictional data.
export function demoFile(): File {
  const rows = [
    ["LOT", "NAME", "SIRE", "TCP", "PWT", "COMMENTS"],
    ...Array.from({ length: 24 }, (_, i) => [
      i + 1, "Demo " + (i + 1), "Sire " + "ABCDE"[i % 5],
      160 - ((i * 7) % 25), 16 + (i % 7), i === 18 ? "Withdrawn" : "",
    ]),
  ];
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), "Sale Catalogue");
  const bytes = XLSX.write(book, { type: "array", bookType: "xlsx" });
  return new File([bytes], "demo.xlsx");
}
