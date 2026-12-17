import { describe, expect, it } from "vitest";
import {
  CatalogueImportError,
  describeImportFailure,
  importCatalogue,
} from "../src/catalogue";
import { planTeam, type Lot } from "../src/planner";
import { corongaRows, workbookBytes } from "./helpers";

function ids(lots: Lot[]): string[] {
  return lots.map((lot) => lot.id);
}

function makeLot(
  id: string,
  position: number,
  tcp: number,
  options: Partial<Pick<Lot, "sire" | "pwt" | "animalId">> = {},
): Lot {
  return {
    id,
    position,
    tcp,
    pwt: options.pwt ?? 20,
    sire: "sire" in options ? (options.sire ?? null) : "Sire A",
    animalId: options.animalId ?? `A${id}`,
  };
}

describe("planner: catalogue sale order and overrides", () => {
  const orderedLots = [
    makeLot("20", 1, 100, { sire: "S1" }),
    makeLot("3", 2, 90, { sire: "S2" }),
    makeLot("11", 3, 80, { sire: "S3" }),
    makeLot("2", 4, 70, { sire: "S4" }),
    makeLot("7", 5, 60, { sire: "S5" }),
  ];
  const rules = { teamSize: 3, minPwt: null, maxPerSire: null };

  it("closes by catalogue row order, not numeric lot order", () => {
    const plan = planTeam({
      lots: orderedLots,
      rules,
      statuses: {},
      closedThroughLotId: "3",
    });
    expect(ids(plan.closedLots)).toEqual(["20", "3"]);
    expect(ids(plan.recommendedLots)).toEqual(["11", "2", "7"]);
    expect(plan.closedThroughPosition).toBe(2);
  });

  it("reopens one passed-in lot without moving the marker", () => {
    const plan = planTeam({
      lots: orderedLots,
      rules: { ...rules, teamSize: 4 },
      statuses: {},
      closedThroughLotId: "3",
      reopenedLotIds: ["20"],
    });
    expect(plan.closedThroughPosition).toBe(2);
    expect(ids(plan.recommendedLots)).toEqual(["20", "11", "2", "7"]);
    expect(ids(plan.closedLots)).toEqual(["3"]);
  });

  it("keeps bought and unavailable lots excluded even when reopened", () => {
    const plan = planTeam({
      lots: orderedLots,
      rules,
      statuses: {
        "20": { status: "bought" },
        "11": { status: "unavailable" },
      },
      closedThroughLotId: "3",
      reopenedLotIds: ["20", "11"],
    });
    expect(ids(plan.boughtLots)).toEqual(["20"]);
    expect(ids(plan.recommendedLots)).toEqual(["2", "7"]);
    expect(plan.recommendedLots.some((lot) => lot.id === "20")).toBe(false);
    expect(plan.recommendedLots.some((lot) => lot.id === "11")).toBe(false);
    expect(ids(plan.closedLots)).toEqual(["3"]);
  });

  it("preserves bought and unavailable status when the marker changes or clears", () => {
    const statuses = {
      "20": { status: "bought" as const },
      "11": { status: "unavailable" as const },
    };
    const marked = planTeam({
      lots: orderedLots,
      rules,
      statuses,
      closedThroughLotId: "3",
    });
    const cleared = planTeam({
      lots: orderedLots,
      rules,
      statuses,
      closedThroughLotId: null,
    });
    expect(ids(marked.boughtLots)).toEqual(["20"]);
    expect(ids(cleared.boughtLots)).toEqual(["20"]);
    expect(cleared.recommendedLots.some((lot) => lot.id === "11")).toBe(false);
    expect(marked.recommendedLots.some((lot) => lot.id === "11")).toBe(false);
  });

  it("uses lot number as a stable tie-breaker", () => {
    const tied = [
      makeLot("10", 1, 100, { sire: "S1" }),
      makeLot("2", 2, 100, { sire: "S2" }),
    ];
    const plan = planTeam({
      lots: tied,
      rules: { teamSize: 1, minPwt: null, maxPerSire: null },
      statuses: {},
    });
    expect(ids(plan.recommendedLots)).toEqual(["2"]);
    expect(ids(plan.alternatives)).toEqual(["10"]);
  });
});

describe("catalogue import: errors and row handling", () => {
  it("rejects duplicate lot numbers instead of silently keeping one", () => {
    const bytes = corongaRows([
      [1, "A1", "Sire A", 150, 20, ""],
      [1, "A2", "Sire B", 151, 21, ""],
    ]);
    expect(() => importCatalogue(bytes)).toThrowError(CatalogueImportError);
    try {
      importCatalogue(bytes);
    } catch (error) {
      expect((error as CatalogueImportError).code).toBe("duplicate-lots");
      expect((error as Error).message).toContain("duplicate lot numbers");
      expect((error as Error).message).toContain("1 (");
    }
  });

  it("reports missing required headers explicitly", () => {
    const bytes = workbookBytes(
      [
        ["LOT", "NAME", "SIRE", "TCP"],
        [1, "A1", "Sire A", 150],
      ],
      "Sale Catalogue",
    );
    expect(() => importCatalogue(bytes)).toThrowError(/missing required/i);
    try {
      importCatalogue(bytes);
    } catch (error) {
      expect((error as CatalogueImportError).code).toBe("missing-headers");
      expect((error as Error).message).toContain("PWT");
    }
  });

  it("reports an unsupported workbook layout explicitly", () => {
    const bytes = workbookBytes([["Anything"], ["Here"]], "Sheet1");
    expect(() => importCatalogue(bytes)).toThrowError(/not supported/i);
    try {
      importCatalogue(bytes);
    } catch (error) {
      expect((error as CatalogueImportError).code).toBe("unsupported-layout");
    }
  });

  it("reports an unreadable workbook clearly", () => {
    let thrown: unknown;
    try {
      importCatalogue(new Uint8Array([0xde, 0xad, 0xbe, 0xef]));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeDefined();
    expect(describeImportFailure(thrown)[0]).toBeTruthy();
  });

  it("parses numeric strings, retains lot suffixes and skips withdrawn rows", () => {
    const bytes = corongaRows([
      ["12A", "A12", "Sire A", "150.25", "18.5", ""],
      ["13", "A13", "Sire B", "151", "17.75", "Withdrawn"],
      [14, "A14", "Sire C", 152, "19", "  "],
    ]);
    const result = importCatalogue(bytes, "sample.xlsx");
    expect(result.lots).toHaveLength(2);
    expect(result.summary.withdrawnLots).toEqual(["13"]);
    expect(result.lots[0]).toMatchObject({
      id: "12A",
      animalId: "A12",
      sire: "Sire A",
      tcp: 150.25,
      pwt: 18.5,
      position: 1,
    });
    expect(result.lots[1]).toMatchObject({
      id: "14",
      tcp: 152,
      pwt: 19,
      position: 2,
    });
  });

  it("reads the Trigger Vale header row and excludes notes saying withdrawn", () => {
    const bytes = workbookBytes(
      [
        [],
        [],
        [],
        [],
        [],
        ["Lot", "Tag", "SIRE", "TCP", "PWT", "Notes"],
        [241, 3040, 231147, 160.45, 20.09, ""],
        [242, 3094, "FEL230315", 166.23, 25.77, "Withdrawn"],
      ],
      "Auction Team",
    );
    const result = importCatalogue(bytes, "trigger.xlsx");
    expect(result.summary.formatId).toBe("trigger-vale");
    expect(result.summary.withdrawnLots).toEqual(["242"]);
    expect(result.lots).toHaveLength(1);
    expect(result.lots[0]).toMatchObject({
      id: "241",
      animalId: "3040",
      sire: "231147",
      tcp: 160.45,
      pwt: 20.09,
    });
  });

  it("keeps incomplete rows in the summary with reasons", () => {
    const bytes = corongaRows([
      ["1", "A1", "Sire A", "not a number", 20, ""],
      ["2", "A2", "", 150, "", ""],
    ]);
    const result = importCatalogue(bytes, "sample.xlsx");
    expect(result.summary.activeLots).toBe(1);
    expect(result.summary.unusableLots).toEqual([
      { lotId: "1", reasons: ["TCP is missing or not a number"] },
      {
        lotId: "2",
        reasons: ["PWT is missing or not a number", "sire is missing"],
      },
    ]);
  });

  it("returns a partial team and shortfall for a small catalogue", () => {
    const result = importCatalogue(
      corongaRows([["1", "A1", "Sire A", 150, 20, ""]]),
      "sample.xlsx",
    );
    const plan = planTeam({
      lots: result.lots,
      rules: { teamSize: 8, minPwt: 18, maxPerSire: 2 },
      statuses: {},
    });
    expect(plan.recommendedLots.map((lot) => lot.id)).toEqual(["1"]);
    expect(plan.shortfall).toBe(7);
  });
});

describe("synthetic sale", () => {
  it("imports only White Suffolk rows from a mixed breed worksheet", () => {
    const bytes = workbookBytes([
      ["Demo"], ["Mixed sale"],
      ["BREED", "LOT", "ANIMAL", "SIRE", "TCP", "PWT"],
      ["WS", "2", "Alpha", "S1", 152, 20],
      ["XX", "3", "Beta", "S2", 163, 22],
    ], "Catalogue");
    expect(ids(importCatalogue(bytes, "demo.xlsx").lots)).toEqual(["2"]);
  });

  it("counts purchases against the sire cap even below the new PWT threshold", () => {
    const lots = [
      makeLot("1", 1, 100, { sire: "A", pwt: 12 }),
      makeLot("2", 2, 99, { sire: "A" }),
      makeLot("3", 3, 98, { sire: "B" }),
      makeLot("4", 4, 97, { sire: "C", pwt: 10 }),
    ];
    const plan = planTeam({
      lots, statuses: { "1": { status: "bought" } },
      rules: { teamSize: 3, minPwt: 18, maxPerSire: 1 },
    });
    expect(ids(plan.boughtLots)).toEqual(["1"]);
    expect(ids(plan.recommendedLots)).toEqual(["3"]);
    expect(plan.shortfall).toBe(1);
  });
});
