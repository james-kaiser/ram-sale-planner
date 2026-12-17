export type LotStatus = "bought" | "unavailable";

export interface Lot {
  /** Display lot identifier, trimmed. Suffixes are kept, e.g. "55A". */
  id: string;
  /** Animal ID shown in the catalogue, when supplied. */
  animalId: string | null;
  /** Sire as displayed in the catalogue. Null means unknown. */
  sire: string | null;
  tcp: number | null;
  pwt: number | null;
  /** 1-based position in the imported catalogue's sale order. */
  position: number;
}

export interface LotState {
  status: LotStatus;
  reason?: string;
}

export interface Rules {
  teamSize: number;
  minPwt: number | null;
  maxPerSire: number | null;
}

export type ConflictCode =
  | "marker-not-found"
  | "bought-under-min-pwt"
  | "bought-unknown-pwt"
  | "bought-unknown-sire"
  | "bought-without-tcp"
  | "sire-cap-exceeded";

export interface PlannerConflict {
  code: ConflictCode;
  message: string;
  lotIds: string[];
}

export interface PassWarning {
  lotId: string;
  lot: Lot;
  feasibleNow: number;
  feasibleAfter: number;
  shortfallIfPassed: number;
  message: string;
}

export interface Plan {
  boughtLots: Lot[];
  recommendedLots: Lot[];
  /** Ranked eligible lots not in the proposed team. May need another lot removed. */
  alternatives: Lot[];
  /** Lots excluded only because they are at or before the closed-through marker. */
  closedLots: Lot[];
  /** Stored reopening exceptions that match this catalogue. */
  reopenedLots: Lot[];
  /** Next catalogue lot after the marker in a sequential sale. */
  currentLot: Lot | null;
  /** Conditional shortfall if the current lot is passed. */
  passWarning: PassWarning | null;
  target: number;
  remainingToBuy: number;
  shortfall: number;
  overTarget: boolean;
  eligibleCount: number;
  teamSize: number;
  averageTcp: number | null;
  sireCounts: Record<string, number>;
  conflicts: PlannerConflict[];
  closedThroughPosition: number | null;
}

export interface PlannerInput {
  lots: readonly Lot[];
  rules: Rules;
  statuses: Readonly<Record<string, LotState>>;
  closedThroughLotId?: string | null;
  reopenedLotIds?: readonly string[];
  /** True only when the buyer has confirmed a sequential sale position. */
  sequentialSale?: boolean;
}

const lotCollator = new Intl.Collator("en-AU", {
  numeric: true,
  sensitivity: "base",
});

export function compareLotIds(a: string, b: string): number {
  return lotCollator.compare(a, b);
}

export function compareRankedLots(a: Lot, b: Lot): number {
  const tcpA = a.tcp ?? Number.NEGATIVE_INFINITY;
  const tcpB = b.tcp ?? Number.NEGATIVE_INFINITY;
  if (tcpA !== tcpB) return tcpB - tcpA;
  const byLot = compareLotIds(a.id, b.id);
  if (byLot !== 0) return byLot;
  return a.position - b.position;
}

function normaliseRules(rules: Rules): Rules {
  const teamSize =
    Number.isFinite(rules.teamSize) && rules.teamSize > 0
      ? Math.floor(rules.teamSize)
      : 0;
  const minPwt =
    rules.minPwt !== null &&
    Number.isFinite(rules.minPwt)
      ? rules.minPwt
      : null;
  const maxPerSire =
    rules.maxPerSire !== null &&
    Number.isFinite(rules.maxPerSire) &&
    rules.maxPerSire > 0
      ? Math.floor(rules.maxPerSire)
      : null;
  return { teamSize, minPwt, maxPerSire };
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function lotIsRuleEligible(lot: Lot, rules: Rules): boolean {
  if (lot.tcp === null) return false;
  if (rules.minPwt !== null) {
    if (lot.pwt === null || lot.pwt < rules.minPwt) return false;
  }
  if (rules.maxPerSire !== null && lot.sire === null) return false;
  return true;
}

function passWarningMessage(lotId: string, shortfall: number): string {
  return `If you pass lot ${lotId}, you'll be ${shortfall} ${
    shortfall === 1 ? "ram" : "rams"
  } short under your current rules.`;
}


/**
 * Pure planning function shared by the browser UI and the tests.
 *
 * Order of exclusion:
 * 1. A lot can hold one manual status. Bought lots are fixed; unavailable lots
 *    are ignored. Withdrawn lots never reach the planner (filtered at import).
 * 2. The closed-through marker excludes lots at or before its catalogue
 *    position. Explicit reopening exceptions override only that closure.
 * 3. Buyer rules filter the remaining candidates.
 * 4. Remaining places are filled greedily in TCP order, respecting purchases
 *    already counted against the sire cap.
 */
export function planTeam(input: PlannerInput): Plan {
  const rules = normaliseRules(input.rules);
  const lots = [...input.lots].sort((a, b) => a.position - b.position);
  const statuses = input.statuses ?? {};
  const conflicts: PlannerConflict[] = [];

  const markerLot = input.closedThroughLotId
    ? lots.find((lot) => lot.id === input.closedThroughLotId)
    : undefined;
  const markerPosition = markerLot ? markerLot.position : null;
  if (input.closedThroughLotId && !markerLot) {
    conflicts.push({
      code: "marker-not-found",
      message: `Closed-through lot ${input.closedThroughLotId} is not in this catalogue.`,
      lotIds: [input.closedThroughLotId],
    });
  }

  const reopened = new Set(input.reopenedLotIds ?? []);
  const boughtLots: Lot[] = [];
  const unavailable = new Set<string>();
  const closedLots: Lot[] = [];
  const reopenedLots: Lot[] = [];

  for (const lot of lots) {
    const state = statuses[lot.id];
    if (state?.status === "bought") {
      boughtLots.push(lot);
    } else if (state?.status === "unavailable") {
      unavailable.add(lot.id);
    }

    if (reopened.has(lot.id)) reopenedLots.push(lot);

    const markerClosed =
      markerPosition !== null &&
      lot.position <= markerPosition &&
      !reopened.has(lot.id);
    if (
      markerClosed &&
      state?.status !== "bought" &&
      state?.status !== "unavailable"
    ) {
      closedLots.push(lot);
    }
  }

  const sireCounts: Record<string, number> = {};
  for (const lot of boughtLots) {
    if (lot.sire !== null) {
      sireCounts[lot.sire] = (sireCounts[lot.sire] ?? 0) + 1;
    }
  }

  const boughtIds = new Set(boughtLots.map((lot) => lot.id));
  for (const lot of boughtLots) {
    if (lot.tcp === null) {
      conflicts.push({
        code: "bought-without-tcp",
        message: `Bought lot ${lot.id} has no valid TCP, so it is kept but cannot be ranked.`,
        lotIds: [lot.id],
      });
    }
  }

  if (rules.minPwt !== null) {
    for (const lot of boughtLots) {
      if (lot.pwt === null) {
        conflicts.push({
          code: "bought-unknown-pwt",
          message: `Bought lot ${lot.id} has no PWT. The minimum PWT rule cannot be verified for this purchase.`,
          lotIds: [lot.id],
        });
      } else if (lot.pwt < rules.minPwt) {
        conflicts.push({
          code: "bought-under-min-pwt",
          message: `Bought lot ${lot.id} has PWT ${lot.pwt}, below your minimum of ${rules.minPwt}. It is kept as a purchase.`,
          lotIds: [lot.id],
        });
      }
    }
  }

  if (rules.maxPerSire !== null) {
    for (const lot of boughtLots) {
      if (lot.sire === null) {
        conflicts.push({
          code: "bought-unknown-sire",
          message: `Bought lot ${lot.id} has no listed sire. The sire cap cannot be verified for this purchase.`,
          lotIds: [lot.id],
        });
      }
    }
    for (const [sire, count] of Object.entries(sireCounts)) {
      if (count > rules.maxPerSire) {
        const ids = boughtLots
          .filter((lot) => lot.sire === sire)
          .map((lot) => lot.id);
        conflicts.push({
          code: "sire-cap-exceeded",
          message: `${count} bought rams are listed under ${sire}, above your cap of ${rules.maxPerSire}. The purchases are kept.`,
          lotIds: ids,
        });
      }
    }
  }

  const candidates = lots.filter((lot) => {
    if (boughtIds.has(lot.id) || unavailable.has(lot.id)) return false;
    if (
      markerPosition !== null &&
      lot.position <= markerPosition &&
      !reopened.has(lot.id)
    ) {
      return false;
    }
    if (lot.tcp === null) return false;
    if (rules.minPwt !== null) {
      if (lot.pwt === null || lot.pwt < rules.minPwt) return false;
    }
    if (rules.maxPerSire !== null && lot.sire === null) return false;
    return true;
  });

  const ranked = candidates.sort(compareRankedLots);
  const target = rules.teamSize;
  const boughtCount = boughtLots.length;
  const remainingToBuy = Math.max(0, target - boughtCount);
  const overTarget = boughtCount > target;

  const recommendedLots: Lot[] = [];
  const selectedIds = new Set<string>();
  if (!overTarget) {
    for (const lot of ranked) {
      if (recommendedLots.length >= remainingToBuy) break;
      if (rules.maxPerSire !== null) {
        const used = lot.sire === null ? 0 : (sireCounts[lot.sire] ?? 0);
        if (used >= rules.maxPerSire) continue;
      }
      recommendedLots.push(lot);
      selectedIds.add(lot.id);
      if (lot.sire !== null) {
        sireCounts[lot.sire] = (sireCounts[lot.sire] ?? 0) + 1;
      }
    }
  }

  const alternatives = overTarget
    ? []
    : ranked.filter((lot) => !selectedIds.has(lot.id));

  const teamLots = [...boughtLots, ...recommendedLots];
  const tcpValues = teamLots
    .map((lot) => lot.tcp)
    .filter((tcp): tcp is number => tcp !== null);
  const averageTcp = tcpValues.length
    ? round2(tcpValues.reduce((sum, tcp) => sum + tcp, 0) / tcpValues.length)
    : null;
  const teamSize = teamLots.length;
  const shortfall = overTarget ? 0 : Math.max(0, target - teamSize);

  const plan: Plan = {
    boughtLots,
    recommendedLots,
    alternatives,
    closedLots,
    reopenedLots,
    currentLot: null,
    passWarning: null,
    target,
    remainingToBuy,
    shortfall,
    overTarget,
    eligibleCount: ranked.length,
    teamSize,
    averageTcp,
    sireCounts,
    conflicts,
    closedThroughPosition: markerPosition,
  };

  const hasSequentialPosition =
    (input.sequentialSale ??
      (input.closedThroughLotId !== null &&
        input.closedThroughLotId !== undefined)) === true &&
    (!input.closedThroughLotId || markerLot !== undefined);
  if (hasSequentialPosition) {
    plan.currentLot =
      lots.find(
        (lot) => markerPosition === null || lot.position > markerPosition,
      ) ?? null;
    const currentLot = plan.currentLot;
    const currentIsUnstatused =
      currentLot !== null && statuses[currentLot.id] === undefined;
    if (
      currentLot !== null &&
      currentIsUnstatused &&
      lotIsRuleEligible(currentLot, rules) &&
      !overTarget &&
      shortfall === 0 &&
      remainingToBuy > 0
    ) {
      const simulated = planTeam({
        ...input,
        sequentialSale: false,
        statuses: {
          ...statuses,
          [currentLot.id]: { status: "unavailable" },
        },
      });
      if (simulated.recommendedLots.length < remainingToBuy) {
        const shortfallIfPassed =
          remainingToBuy - simulated.recommendedLots.length;
        plan.passWarning = {
          lotId: currentLot.id,
          lot: currentLot,
          feasibleNow: recommendedLots.length,
          feasibleAfter: simulated.recommendedLots.length,
          shortfallIfPassed,
          message: passWarningMessage(currentLot.id, shortfallIfPassed),
        };
      }
    }
  }

  return plan;
}
