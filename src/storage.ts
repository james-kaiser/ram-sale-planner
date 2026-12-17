import type { ImportSummary } from "./catalogue";
import type { Lot, LotState, Rules } from "./planner";

export const STORAGE_KEY = "ram-sale-planner:v1";
export const STORAGE_VERSION = 1;

export type SaleMode = "sequential" | "simultaneous";

export interface PlanningContext {
  id: string;
  formatId: string;
  saleName: string;
  breed: string;
  saleDate: string;
  sourceFilename: string;
  importedAt: string;
  lots: Lot[];
  summary: ImportSummary;
  rules: Rules;
  statuses: Record<string, LotState>;
  saleMode: SaleMode;
  closedThroughLotId: string | null;
  reopenedLotIds: string[];
}

export interface PersistedState {
  version: typeof STORAGE_VERSION;
  contexts: PlanningContext[];
  activeContextId: string | null;
}

export interface LoadResult {
  state: PersistedState;
  error: string | null;
}

export function defaultRules(): Rules {
  return { teamSize: 8, minPwt: null, maxPerSire: null };
}

export function emptyState(): PersistedState {
  return { version: STORAGE_VERSION, contexts: [], activeContextId: null };
}

export function createContextId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `ctx-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalisePlanningContext(value: unknown): PlanningContext | null {
  if (!value || typeof value !== "object") return null;
  const context = value as Partial<PlanningContext>;
  if (
    typeof context.id !== "string" ||
    typeof context.saleName !== "string" ||
    !Array.isArray(context.lots) ||
    !context.lots.every(
      (lot) =>
        lot &&
        typeof lot.id === "string" &&
        typeof lot.position === "number",
    ) ||
    !context.rules ||
    typeof context.rules.teamSize !== "number" ||
    !context.summary ||
    typeof context.summary !== "object" ||
    typeof context.summary.activeLots !== "number" ||
    !Array.isArray(context.summary.withdrawnLots) ||
    !Array.isArray(context.summary.unusableLots) ||
    !context.statuses ||
    typeof context.statuses !== "object" ||
    (context.closedThroughLotId !== null &&
      typeof context.closedThroughLotId !== "string") ||
    !Array.isArray(context.reopenedLotIds)
  ) {
    return null;
  }
  return {
    ...(context as PlanningContext),
    saleMode: context.saleMode === "simultaneous" ? "simultaneous" : "sequential",
  };
}

function parseState(raw: string): PersistedState {
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Saved data is not an object.");
  }
  const candidate = parsed as Partial<PersistedState>;
  if (
    candidate.version !== STORAGE_VERSION ||
    !Array.isArray(candidate.contexts)
  ) {
    throw new Error("Saved data has an unsupported format.");
  }
  const contexts = candidate.contexts
    .map(normalisePlanningContext)
    .filter((context): context is PlanningContext => context !== null);
  if (contexts.length !== candidate.contexts.length) {
    throw new Error("Saved data contains an invalid planning context.");
  }
  let activeContextId =
    typeof candidate.activeContextId === "string"
      ? candidate.activeContextId
      : null;
  if (
    activeContextId !== null &&
    !contexts.some((context) => context.id === activeContextId)
  ) {
    activeContextId = contexts[0]?.id ?? null;
  }
  return {
    version: STORAGE_VERSION,
    contexts,
    activeContextId: activeContextId ?? contexts[0]?.id ?? null,
  };
}

function getStorage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadState(): LoadResult {
  const storage = getStorage();
  if (!storage) {
    return {
      state: emptyState(),
      error:
        "Browser storage is unavailable. The planner still works, but changes will be lost when this page is refreshed.",
    };
  }
  let raw: string | null;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    return {
      state: emptyState(),
      error:
        "Browser storage could not be read. The planner still works, but changes will be lost when this page is refreshed.",
    };
  }
  if (!raw) return { state: emptyState(), error: null };
  try {
    return { state: parseState(raw), error: null };
  } catch {
    return {
      state: emptyState(),
      error:
        "Saved sale data could not be read and was not loaded. Import the catalogue again. The damaged data has been left in place for recovery.",
    };
  }
}

export function saveState(state: PersistedState): string | null {
  const storage = getStorage();
  if (!storage) {
    return "Browser storage is unavailable. The planner still works, but changes will not survive a refresh.";
  }
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
    return null;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return `Changes could not be saved on this device. The planner still works, but a refresh may lose them. ${detail}`;
  }
}

export function activeContext(state: PersistedState): PlanningContext | null {
  if (!state.activeContextId) return null;
  return (
    state.contexts.find((context) => context.id === state.activeContextId) ??
    state.contexts[0] ??
    null
  );
}
