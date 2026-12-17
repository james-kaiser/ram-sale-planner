import { demoFile } from "./demo";
import "./styles.css";
import {
  CATALOGUE_FORMATS,
  describeImportFailure,
  importCatalogue,
  type CatalogueFormat,
} from "./catalogue";
import { planTeam, type Lot, type Plan } from "./planner";
import {
  activeContext,
  createContextId,
  defaultRules,
  loadState,
  saveState,
  STORAGE_VERSION,
  type PersistedState,
  type PlanningContext,
} from "./storage";

const app = document.getElementById("app")!;

const loaded = loadState();
let state: PersistedState = loaded.state;
let storageError: string | null = loaded.error;
let importError: string[] | null = null;
let importing = false;
let actionTapPending = false;
let actionTapTimer: number | undefined;
let changeRenderTimer: number | undefined;

const numberFormat = new Intl.NumberFormat("en-AU", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const dateFormat = new Intl.DateTimeFormat("en-AU", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function esc(value: unknown): string {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character]!,
  );
}

function metric(value: number | null): string {
  return value === null ? "—" : numberFormat.format(value);
}

function importedLabel(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateFormat.format(date);
}

function currentContext(): PlanningContext | null {
  return activeContext(state);
}

function persist(): void {
  storageError = saveState(state);
}

function render(): void {
  const scrollY = window.scrollY;
  const context = currentContext();
  const plan = context ? buildPlan(context) : null;
  app.innerHTML = `
    <header class="app-header">
      <div class="shell header-inner">
        <div class="brand">
          <span class="brand-mark" aria-hidden="true">R</span>
          <div>
            <h1>Ram Sale Planner</h1>
            <p>Rebuild your ram team as the sale moves.</p>
          </div>
        </div>
        <div class="header-actions">
          ${
            context
              ? `<label class="button secondary compact" for="catalogue-file">Import another catalogue</label>`
              : ""
          }
          ${
            state.contexts.length > 1
              ? `<label class="context-picker" for="context-select">
                   <span>Sale</span>
                   <select id="context-select" data-context-switch>
                     ${state.contexts
                       .map(
                         (item) => `<option value="${esc(item.id)}" ${
                           item.id === context?.id ? "selected" : ""
                         }>${esc(item.saleName)} · ${esc(importedLabel(item.importedAt))}</option>`,
                       )
                       .join("")}
                   </select>
                 </label>`
              : ""
          }
          <input
            id="catalogue-file"
            class="visually-hidden"
            type="file"
            accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
            data-import-input
          />
        </div>
      </div>
    </header>
    <main class="shell">
      ${renderBanners()}
      ${context && plan ? renderSale(context, plan) : renderStart()}
    </main>
    <footer class="shell app-footer">
      <p>Workbook contents, rules and sale notes stay in this browser.</p>
      <p>TCP is the ranking index. A sire cap uses the listed sire only; it is not a kinship or inbreeding estimate.</p>
    </footer>
    ${context && plan ? renderCloseDialog(context) : ""}
  `;
  window.scrollTo(0, scrollY);
}

function buildPlan(context: PlanningContext): Plan {
  return planTeam({
    lots: context.lots,
    rules: context.rules,
    statuses: context.statuses,
    closedThroughLotId: context.closedThroughLotId,
    reopenedLotIds: context.reopenedLotIds,
    sequentialSale: context.saleMode === "sequential",
  });
}

function renderBanners(): string {
  const banners: string[] = [];
  if (storageError) {
    banners.push(
      `<div class="banner error" role="alert" data-testid="storage-error">
        <strong>Storage problem.</strong> ${esc(storageError)}
      </div>`,
    );
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    banners.push(
      `<div class="banner info" role="status">
        <strong>Offline.</strong> The loaded sale works offline. Changes are kept on this device.
      </div>`,
    );
  }
  if (importError) {
    banners.push(
      `<div class="banner error" role="alert" data-testid="import-error">
        <div class="banner-heading">
          <strong>Catalogue not imported.</strong>
          <button class="link-button" type="button" data-action="dismiss-import-error">Dismiss</button>
        </div>
        <ul>${importError.map((line) => `<li>${esc(line)}</li>`).join("")}</ul>
        ${currentContext() ? "<p>The current sale is still open below. Nothing was replaced.</p>" : ""}
      </div>`,
    );
  }
  if (importing) {
    banners.push(
      `<div class="banner info" role="status">Reading the workbook on this device…</div>`,
    );
  }
  return banners.join("");
}

function renderStart(): string {
  return `
    <section class="hero panel">
      <p class="eyebrow">Sale-day team builder</p>
      <h2>Upload a sale catalogue to start.</h2>
      <p class="lede">
        Set how many rams you need, add a minimum PWT or a cap on rams by the same listed sire,
        then keep the proposed team up to date as lots sell or fail inspection.
      </p>
      <label class="upload-zone ${importing ? "is-disabled" : ""}" for="catalogue-file">
        <span class="upload-icon" aria-hidden="true">↑</span>
        <span class="upload-title">${importing ? "Reading workbook…" : "Choose an Excel catalogue"}</span>
        <span class="small">Supported: Coronga, Felix Rams or Trigger Vale (.xlsx)</span>
      </label>
      <button class="button secondary" data-action="demo">Try a fictional sale</button>
      <p class="small privacy-note">
        The workbook is read in this browser and is never uploaded. Your catalogue and sale-day
        plan are saved on this device.
      </p>
    </section>
    <section class="format-grid" aria-label="Supported catalogue formats">
      ${Object.values(CATALOGUE_FORMATS).map(renderFormatCard).join("")}
    </section>
    <section class="panel start-help">
      <h2>How the sale-day view works</h2>
      <ol class="steps">
        <li><strong>Rules.</strong> The planner ranks active lots by Terminal Carcase Production (TCP). Minimum PWT and sire cap are optional and start off.</li>
        <li><strong>Team.</strong> The top eligible lots fill your team. Bought lots stay fixed and count toward your target and the sire cap.</li>
        <li><strong>Sale order.</strong> Close through the current lot to remove earlier lots. Reopen an individual passed-in lot when it comes back.</li>
      </ol>
    </section>
  `;
}

function renderFormatCard(format: CatalogueFormat): string {
  return `
    <article class="format-card">
      <p class="eyebrow">${esc(format.sellerName)}</p>
      <h3>${esc(format.saleName)}</h3>
      <p>${esc(format.breed)} · ${esc(format.saleDate)}</p>
      <p class="small">Worksheet “${esc(format.sheetName)}”, header row ${format.headerRow}.</p>
      <a href="${esc(format.sourcePage)}" target="_blank" rel="noreferrer">Seller catalogue page</a>
    </article>
  `;
}

function renderPassWarning(plan: Plan): string {
  if (!plan.passWarning) return "";
  const warning = plan.passWarning;
  return `
    <div class="pass-warning" role="alert" data-testid="pass-warning">
      <span class="pass-warning-mark" aria-hidden="true">!</span>
      <div class="pass-warning-body">
        <p class="eyebrow">Current lot ${esc(warning.lotId)}</p>
        <strong>${esc(warning.message)}</strong>
        <p class="small">Lot statuses are unchanged. This warning updates as the sale moves.</p>
      </div>
    </div>
  `;
}

function renderSale(context: PlanningContext, plan: Plan): string {
  return `
    ${renderPassWarning(plan)}
    ${renderSaleHead(context)}
    <div class="sale-layout">
      <div class="sale-main">
        ${renderRules(context)}
        ${renderSaleOrder(context, plan)}
        ${renderSummary(plan)}
        ${renderTeam(context, plan)}
        ${renderAlternatives(context, plan)}
      </div>
      <aside class="sale-aside">
        ${renderUnavailable(context)}
        ${renderImportDetails(context, plan)}
      </aside>
    </div>
  `;
}

function renderSaleHead(context: PlanningContext): string {
  const summary = context.summary;
  return `
    <section class="panel sale-head">
      <div>
        <p class="eyebrow">Sale-day plan</p>
        <h2>${esc(context.saleName)}</h2>
        <p class="sale-meta">${esc(context.breed)} · ${esc(context.saleDate)}</p>
      </div>
      <div class="sale-facts">
        <span class="badge strong" data-testid="active-lots">${summary.activeLots} active lots</span>
        <span class="small">${summary.identifiableLots} identified · ${summary.withdrawnLots.length} withdrawn</span>
      </div>
    </section>
  `;
}

function renderRules(context: PlanningContext): string {
  const { rules } = context;
  const minOn = rules.minPwt !== null;
  const capOn = rules.maxPerSire !== null;
  return `
    <section class="panel rules-panel" aria-labelledby="rules-heading">
      <div class="panel-heading">
        <div>
          <p class="eyebrow">Buying rules</p>
          <h2 id="rules-heading">Your team size and limits</h2>
        </div>
        <span class="small">Changes apply immediately</span>
      </div>
      <div class="rules-grid">
        <label class="field" for="team-size">
          <span>Rams needed</span>
          <input id="team-size" type="number" inputmode="numeric" min="1" max="999" step="1"
            value="${context.rules.teamSize}" data-rule="teamSize" />
        </label>
        <div class="rule-optional ${minOn ? "is-on" : ""}">
          <label class="check-row" for="min-pwt-on">
            <input id="min-pwt-on" type="checkbox" ${minOn ? "checked" : ""} data-rule-toggle="minPwt" />
            <span>Minimum PWT</span>
          </label>
          <label class="field compact-field" for="min-pwt-value">
            <span class="visually-hidden">Minimum post-weaning weight ASBV</span>
            <input id="min-pwt-value" type="number" inputmode="decimal" step="0.01"
              value="${minOn ? rules.minPwt : 18}" ${minOn ? "" : "disabled"} data-rule-value="minPwt" />
          </label>
          <p class="small">${
            minOn
              ? "Post-weaning weight ASBV. Only lots at or above this value stay eligible."
              : "Post-weaning weight ASBV. Off until ticked."
          }</p>
        </div>
        <div class="rule-optional ${capOn ? "is-on" : ""}">
          <label class="check-row" for="max-sire-on">
            <input id="max-sire-on" type="checkbox" ${capOn ? "checked" : ""} data-rule-toggle="maxPerSire" />
            <span>Maximum per listed sire</span>
          </label>
          <label class="field compact-field" for="max-sire-value">
            <span class="visually-hidden">Maximum number of rams by the same listed sire</span>
            <input id="max-sire-value" type="number" inputmode="numeric" min="1" step="1"
              value="${capOn ? rules.maxPerSire : 2}" ${capOn ? "" : "disabled"} data-rule-value="maxPerSire" />
          </label>
          <p class="small">${
            capOn
              ? "Counts bought rams too. Limits how many lots from one listed sire can be picked."
              : "Counts bought rams too. Off until ticked."
          }</p>
        </div>
      </div>
    </section>
  `;
}

function currentLotNote(context: PlanningContext, lot: Lot): string {
  const state = context.statuses[lot.id];
  if (state?.status === "bought") return "Marked bought. It stays in the team.";
  if (state?.status === "unavailable") return "Marked unavailable.";
  if (lot.tcp === null) return "No valid TCP, so it cannot be ranked.";
  const { rules } = context;
  if (
    rules.minPwt !== null &&
    (lot.pwt === null || lot.pwt < rules.minPwt)
  ) {
    return `Below your minimum PWT of ${rules.minPwt}.`;
  }
  if (rules.maxPerSire !== null && lot.sire === null) {
    return "Sire unknown, so the sire cap cannot be checked.";
  }
  return "Eligible under the current rules.";
}

function renderSaleOrder(context: PlanningContext, plan: Plan): string {
  const sequential = context.saleMode === "sequential";
  const marker = sequential ? context.closedThroughLotId : null;
  const markerLot = marker
    ? context.lots.find((lot) => lot.id === marker)
    : undefined;
  const closedCount = plan.closedLots.length;
  const reopenedLots = plan.reopenedLots;
  const currentLot = sequential ? plan.currentLot : null;
  return `
    <section class="panel sale-order-panel" aria-labelledby="sale-order-heading">
      <div class="panel-heading">
        <div>
          <p class="eyebrow">Sale type and order</p>
          <h2 id="sale-order-heading">Sale order</h2>
        </div>
        ${
          sequential
            ? `<button class="button secondary small-button" type="button" data-action="open-close-dialog">${
                marker ? "Change marker" : "Closed through lot…"
              }</button>`
            : ""
        }
      </div>
      <div class="sale-mode" role="radiogroup" aria-label="Sale type">
        <label class="mode-option">
          <input type="radio" name="sale-mode" value="sequential" data-sale-mode ${
            sequential ? "checked" : ""
          } />
          <span><strong>Sequential sale</strong><small>Lots sell in catalogue order</small></span>
        </label>
        <label class="mode-option">
          <input type="radio" name="sale-mode" value="simultaneous" data-sale-mode ${
            sequential ? "" : "checked"
          } />
          <span><strong>Simultaneous sale</strong><small>No order marker or pass warning</small></span>
        </label>
      </div>
      ${
        !sequential
          ? `<p class="small sale-mode-note">
               Simultaneous sale. The sale-order marker and the pass-lot warning are off.
             </p>`
          : `${
              currentLot
                ? `<div class="current-lot-box" data-testid="current-lot">
                     <span class="badge strong">Current lot</span>
                     <div>
                       <strong>Lot ${esc(currentLot.id)}</strong>
                       <p class="small">${esc(currentLot.animalId ?? "No animal ID")} · ${esc(currentLot.sire ?? "Sire unknown")} · TCP ${metric(currentLot.tcp)} · PWT ${metric(currentLot.pwt)}</p>
                       <p class="small">${esc(currentLotNote(context, currentLot))}</p>
                     </div>
                   </div>`
                : `<p class="small">No current lot. The marker is at the end of the catalogue.</p>`
            }
            ${
              marker && markerLot
                ? `<div class="marker-box" data-testid="marker-label">
                     <span class="badge strong">Closed through</span>
                     <div>
                       <strong>Lot ${esc(markerLot.id)}</strong>
                       <p class="small">Catalogue sale position ${markerLot.position}. Earlier lots are closed.</p>
                     </div>
                     <button class="link-button" type="button" data-action="clear-marker">Clear marker</button>
                   </div>`
                : `<p class="small">
                     For a sequential sale, choose the lot the auction has reached. That lot and all earlier
                     lots in catalogue order are closed together.
                   </p>`
            }
            ${
              marker && reopenedLots.length > 0
                ? `<div class="reopened-box">
                     <h3>Reopened passed-in lots</h3>
                     <ul class="compact-list">
                       ${reopenedLots
                         .map(
                           (lot) => `<li>
                             <span><strong>Lot ${esc(lot.id)}</strong> · ${esc(lot.sire ?? "Sire unknown")}</span>
                             <button class="link-button" type="button" data-action="undo-reopen" data-lot="${esc(lot.id)}">Undo reopening</button>
                           </li>`,
                         )
                         .join("")}
                     </ul>
                   </div>`
                : ""
            }
            ${
              marker && closedCount > 0
                ? `<details class="closed-details">
                     <summary>Closed by marker: ${closedCount} lots <span class="small">(open to reopen an individual passed-in lot)</span></summary>
                     <ul class="closed-list">
                       ${plan.closedLots
                         .map(
                           (lot) => `<li data-closed-lot="${esc(lot.id)}">
                             <div class="closed-lot-text">
                               <strong>Lot ${esc(lot.id)}</strong>
                               <span class="small">${esc(lot.animalId ?? "No animal ID")} · ${esc(lot.sire ?? "Sire unknown")} · TCP ${metric(lot.tcp)} · PWT ${metric(lot.pwt)}</span>
                             </div>
                             <button class="button secondary small-button" type="button" data-action="reopen-lot" data-lot="${esc(lot.id)}">Reopen passed-in lot</button>
                           </li>`,
                         )
                         .join("")}
                     </ul>
                   </details>`
                : ""
            }`
      }
    </section>
  `;
}

function renderSummary(plan: Plan): string {
  const collisionText =
    plan.shortfall > 0
      ? `<div class="notice warning" role="status">
           <strong>${plan.shortfall} ${plan.shortfall === 1 ? "ram" : "rams"} short.</strong>
           The rules do not allow a full team from the remaining lots.
         </div>`
      : "";
  const overText = plan.overTarget
    ? `<div class="notice warning" role="status">
         <strong>Over target by ${plan.boughtLots.length - plan.target}.</strong>
         You have ${plan.boughtLots.length} bought rams for a target of ${plan.target}. No further recommendations are shown.
       </div>`
    : "";
  const conflicts =
    plan.conflicts.length > 0
      ? `<div class="conflicts">
           <h3>Rule conflicts to check</h3>
           <ul>${plan.conflicts
             .map((conflict) => `<li>${esc(conflict.message)}</li>`)
             .join("")}</ul>
         </div>`
      : "";
  const sireSummary = Object.entries(plan.sireCounts);
  return `
    <section class="panel plan-summary" aria-live="polite" aria-labelledby="summary-heading">
      <div class="panel-heading">
        <div>
          <p class="eyebrow">Today</p>
          <h2 id="summary-heading">Sale position</h2>
        </div>
        <span class="small">${sireSummary.length} ${sireSummary.length === 1 ? "listed sire" : "listed sires"} in team</span>
      </div>
      <div class="metrics">
        <div class="metric">
          <span>Still to buy</span>
          <strong data-metric="remaining">${plan.remainingToBuy}</strong>
          <small>target ${plan.target}</small>
        </div>
        <div class="metric">
          <span>Team filled</span>
          <strong data-metric="team-size">${plan.teamSize}/${plan.target}</strong>
          <small>${plan.boughtLots.length} bought · ${plan.recommendedLots.length} recommended</small>
        </div>
        <div class="metric">
          <span>Mean TCP</span>
          <strong data-metric="mean-tcp">${metric(plan.averageTcp)}</strong>
          <small>proposed team</small>
        </div>
        <div class="metric">
          <span>Short</span>
          <strong data-metric="shortfall" class="${plan.shortfall > 0 ? "warning-text" : ""}">${plan.shortfall}</strong>
          <small>${plan.eligibleCount} eligible lots</small>
        </div>
      </div>
      ${overText}
      ${collisionText}
      ${conflicts}
    </section>
  `;
}

function renderTeam(context: PlanningContext, plan: Plan): string {
  const total = plan.teamSize;
  return `
    <section class="panel team-panel" aria-labelledby="team-heading">
      <div class="panel-heading">
        <div>
          <p class="eyebrow">Proposed team</p>
          <h2 id="team-heading">${total} ${total === 1 ? "ram" : "rams"} for ${plan.target}</h2>
        </div>
        <span class="small">Ranked by TCP</span>
      </div>
      ${
        plan.recommendedLots.length > 0
          ? `<div class="team-group">
               <h3 class="group-heading">Recommended now <span>${plan.recommendedLots.length}</span></h3>
               <div class="lot-list">
                 ${plan.recommendedLots
                   .map((lot, index) =>
                     renderLotCard(lot, {
                       source: "recommended",
                       rank: index + 1,
                       context,
                     }),
                   )
                   .join("")}
               </div>
             </div>`
          : `<p class="empty-state">${
              plan.overTarget
                ? "No further recommendations while you are over target."
                : plan.remainingToBuy === 0
                  ? "Your target is covered by bought rams."
                  : "No eligible lots under the current rules."
            }</p>`
      }
      ${
        plan.boughtLots.length > 0
          ? `<div class="team-group bought-group">
               <h3 class="group-heading">Bought and fixed <span>${plan.boughtLots.length}</span></h3>
               <div class="lot-list">
                 ${plan.boughtLots
                   .map((lot) => renderLotCard(lot, { source: "bought", context }))
                   .join("")}
               </div>
             </div>`
          : ""
      }
      ${
        plan.shortfall > 0
          ? `<p class="shortfall-line" data-testid="shortfall-line">
               <strong>Shortfall: ${plan.shortfall}.</strong>
               Add eligible lots, relax a rule, or reopen a passed-in lot.
             </p>`
          : ""
      }
    </section>
  `;
}

interface LotCardOptions {
  source: "recommended" | "alternative" | "bought";
  rank?: number;
  context: PlanningContext;
}

function renderLotCard(lot: Lot, options: LotCardOptions): string {
  const isBought = options.source === "bought";
  const isAlternative = options.source === "alternative";
  const badge = isBought
    ? `<span class="badge bought">Bought</span>`
    : isAlternative
      ? `<span class="badge alternative">Backup${options.rank ? ` ${options.rank}` : ""}</span>`
      : `<span class="badge recommended">Pick ${options.rank ?? ""}</span>`;
  const actionAttribute = isBought
    ? `data-team-lot="${esc(lot.id)}" data-team-source="bought"`
    : isAlternative
      ? `data-alt-lot="${esc(lot.id)}"`
      : `data-team-lot="${esc(lot.id)}" data-team-source="recommended"`;
  return `
    <article class="lot-card ${isBought ? "is-bought" : ""}" ${actionAttribute}>
      <div class="lot-top">
        <div class="lot-id">
          <span class="lot-label">Lot</span>
          <strong>${esc(lot.id)}</strong>
        </div>
        ${badge}
      </div>
      <dl class="lot-facts">
        <div><dt>Animal</dt><dd>${esc(lot.animalId ?? "—")}</dd></div>
        <div><dt>Sire</dt><dd>${esc(lot.sire ?? "Unknown")}</dd></div>
        <div><dt>TCP</dt><dd class="figure">${metric(lot.tcp)}</dd></div>
        <div><dt>PWT</dt><dd class="figure">${metric(lot.pwt)}</dd></div>
      </dl>
      <div class="card-footer">
        <span class="small">Sale order ${lot.position}</span>
        <div class="card-actions">
          ${
            isBought
              ? `<button class="button secondary" type="button" data-action="undo-status" data-lot="${esc(lot.id)}">Undo purchase</button>`
              : `<button class="button danger-soft" type="button" data-action="set-unavailable" data-lot="${esc(lot.id)}">Unavailable</button>
                 <button class="button primary" type="button" data-action="set-bought" data-lot="${esc(lot.id)}">Bought</button>`
          }
        </div>
      </div>
    </article>
  `;
}

function renderAlternatives(context: PlanningContext, plan: Plan): string {
  if (plan.alternatives.length === 0) {
    return `
      <section class="panel alternatives-panel" aria-labelledby="alternatives-heading">
        <div class="panel-heading">
          <div>
            <p class="eyebrow">Backups</p>
            <h2 id="alternatives-heading">Alternatives</h2>
          </div>
        </div>
        <p class="empty-state">No eligible alternatives under the current rules.</p>
      </section>
    `;
  }
  const visible = plan.alternatives.slice(0, 5);
  const more = plan.alternatives.slice(5);
  return `
    <section class="panel alternatives-panel" aria-labelledby="alternatives-heading">
      <div class="panel-heading">
        <div>
          <p class="eyebrow">Backups</p>
          <h2 id="alternatives-heading">Alternatives</h2>
        </div>
        <span class="small">${plan.alternatives.length} eligible</span>
      </div>
      <p class="list-label">
        Ranked backups. Some may require another lot to be removed from the team first.
      </p>
      <div class="lot-list">
        ${visible
          .map((lot, index) =>
            renderLotCard(lot, {
              source: "alternative",
              rank: index + 1,
              context,
            }),
          )
          .join("")}
      </div>
      ${
        more.length > 0
          ? `<details class="more-alternatives">
               <summary>Show ${more.length} more alternatives</summary>
               <div class="lot-list">
                 ${more
                   .map((lot, index) =>
                     renderLotCard(lot, {
                       source: "alternative",
                       rank: visible.length + index + 1,
                       context,
                     }),
                   )
                   .join("")}
               </div>
             </details>`
          : ""
      }
    </section>
  `;
}

function renderUnavailable(context: PlanningContext): string {
  const unavailableLots = context.lots
    .filter((lot) => context.statuses[lot.id]?.status === "unavailable")
    .sort((a, b) => a.position - b.position);
  if (unavailableLots.length === 0) return "";
  return `
    <section class="panel unavailable-panel" aria-labelledby="unavailable-heading">
      <div class="panel-heading">
        <div>
          <p class="eyebrow">Removed</p>
          <h2 id="unavailable-heading">Unavailable lots</h2>
        </div>
        <span class="small">${unavailableLots.length}</span>
      </div>
      <div class="removed-list">
        ${unavailableLots
          .map((lot) => {
            const stateForLot = context.statuses[lot.id];
            return `<article class="removed-card" data-unavailable-lot="${esc(lot.id)}">
              <div class="lot-top">
                <div class="lot-id">
                  <span class="lot-label">Lot</span>
                  <strong>${esc(lot.id)}</strong>
                </div>
                <span class="badge unavailable">Unavailable</span>
              </div>
              <p class="small">${esc(lot.animalId ?? "No animal ID")} · ${esc(lot.sire ?? "Sire unknown")} · TCP ${metric(lot.tcp)} · PWT ${metric(lot.pwt)}</p>
              <label class="reason-field">
                <span>Reason (optional)</span>
                <input type="text" maxlength="120" placeholder="Sold, over limit, failed inspection…"
                  value="${esc(stateForLot?.reason ?? "")}" data-reason-lot="${esc(lot.id)}" />
              </label>
              ${
                stateForLot?.reason
                  ? `<p class="reason-display">Excluded: ${esc(stateForLot.reason)}</p>`
                  : ""
              }
              <button class="button secondary" type="button" data-action="undo-status" data-lot="${esc(lot.id)}">Undo unavailable</button>
            </article>`;
          })
          .join("")}
      </div>
    </section>
  `;
}

function renderImportDetails(context: PlanningContext, plan: Plan): string {
  const summary = context.summary;
  const otherBreeds =
    summary.otherBreedRows > 0
      ? `<p><strong>${summary.otherBreedRows}</strong> rows from other breeds were skipped${summary.otherBreeds.length ? ` (${esc(summary.otherBreeds.join(", "))})` : ""}.</p>`
      : "";
  return `
    <section class="panel import-panel" aria-labelledby="import-heading">
      <div class="panel-heading">
        <div>
          <p class="eyebrow">Catalogue</p>
          <h2 id="import-heading">Import summary</h2>
        </div>
      </div>
      <dl class="summary-grid">
        <div><dt>Identified</dt><dd>${summary.identifiableLots}</dd></div>
        <div><dt>Withdrawn</dt><dd>${summary.withdrawnLots.length}</dd></div>
        <div><dt>Active</dt><dd>${summary.activeLots}</dd></div>
        <div><dt>Incomplete</dt><dd>${summary.unusableLots.length}</dd></div>
      </dl>
      <p class="small">${esc(summary.breed)} · ${esc(summary.saleDate)}</p>
      ${otherBreeds}
      <details class="import-details">
        <summary>Import details and row notes</summary>
        <p class="small">File: ${esc(summary.sourceFilename)}</p>
        <p class="small">Imported: ${esc(importedLabel(summary.importedAt))}</p>
        ${
          summary.withdrawnLots.length > 0
            ? `<p class="small"><strong>Withdrawn lots:</strong> ${esc(summary.withdrawnLots.join(", "))}</p>`
            : ""
        }
        ${
          summary.unusableLots.length > 0
            ? `<div class="unusable-list">
                 <h3>Rows with missing values</h3>
                 <ul>${summary.unusableLots
                   .map(
                     (item) =>
                       `<li>Lot ${esc(item.lotId)}: ${esc(item.reasons.join("; "))}</li>`,
                   )
                   .join("")}</ul>
               </div>`
            : ""
        }
        <p class="small">${summary.skippedRows} title, footer or blank rows skipped.</p>
        <p class="small">Marker: ${
          plan.closedThroughPosition === null
            ? "not set"
            : `catalogue position ${plan.closedThroughPosition}`
        }.</p>
      </details>
    </section>
  `;
}

function renderCloseDialog(context: PlanningContext): string {
  const lots = [...context.lots].sort((a, b) => a.position - b.position);
  return `
    <dialog id="close-dialog" class="dialog">
      <form data-form="close-through">
        <div class="dialog-heading">
          <h2>Closed through lot…</h2>
          <button class="link-button" type="button" data-action="close-close-dialog" aria-label="Cancel">Close</button>
        </div>
        <p>
          Choose the lot the auction has reached. That lot and every earlier lot in catalogue sale
          order will be closed together. Bought and unavailable lots keep their status.
        </p>
        <label class="field" for="close-lot-select">
          <span>Closed through lot</span>
          <select id="close-lot-select" required>
            <option value="" ${context.closedThroughLotId ? "" : "selected"} disabled>Choose a lot</option>
            ${lots
              .map(
                (lot) => `<option value="${esc(lot.id)}" ${
                  context.closedThroughLotId === lot.id ? "selected" : ""
                }>Lot ${esc(lot.id)} · ${esc(lot.animalId ?? "No animal ID")} · ${esc(lot.sire ?? "Sire unknown")} · position ${lot.position}</option>`,
              )
              .join("")}
          </select>
        </label>
        <div class="dialog-actions">
          <button class="button secondary" type="button" data-action="close-close-dialog">Cancel</button>
          <button class="button primary" type="submit">Close earlier lots</button>
        </div>
      </form>
    </dialog>
  `;
}

function updateContext(mutator: (context: PlanningContext) => void): void {
  const context = currentContext();
  if (!context) return;
  mutator(context);
  persist();
  render();
}

/**
 * Rule and reason edits can arrive as a blur immediately before a lot button
 * click. Persist the edit, but let the click land before replacing the DOM.
 * If no action follows, the fallback render still updates the screen.
 */
function updateContextFromInput(
  mutator: (context: PlanningContext) => void,
): void {
  const context = currentContext();
  if (!context) return;
  mutator(context);
  persist();
  if (actionTapPending) {
    if (changeRenderTimer !== undefined) {
      window.clearTimeout(changeRenderTimer);
    }
    changeRenderTimer = window.setTimeout(() => {
      changeRenderTimer = undefined;
      render();
    }, 800);
    return;
  }
  render();
}

function setRuleNumber(
  context: PlanningContext,
  rule: "teamSize" | "minPwt" | "maxPerSire",
  raw: string,
  toggle: boolean,
): void {
  if (toggle) {
    if (raw.trim() === "") return;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;
    context.rules.minPwt = rule === "minPwt" ? parsed : context.rules.minPwt;
    context.rules.maxPerSire =
      rule === "maxPerSire" ? Math.max(1, Math.floor(parsed)) : context.rules.maxPerSire;
    return;
  }
  if (rule === "teamSize") {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      context.rules.teamSize = Math.min(999, parsed);
    }
  }
}

function toggleRule(
  context: PlanningContext,
  rule: "minPwt" | "maxPerSire",
  enabled: boolean,
): void {
  if (!enabled) {
    context.rules[rule] = null;
    return;
  }
  if (rule === "minPwt") {
    const input = document.getElementById("min-pwt-value") as HTMLInputElement | null;
    const parsed = input ? Number(input.value) : Number.NaN;
    context.rules.minPwt = Number.isFinite(parsed) ? parsed : 18;
  } else {
    const input = document.getElementById("max-sire-value") as HTMLInputElement | null;
    const parsed = input ? Number.parseInt(input.value, 10) : Number.NaN;
    context.rules.maxPerSire = Number.isFinite(parsed) && parsed > 0 ? parsed : 2;
  }
}

async function handleFile(file: File, demo = false): Promise<void> {
  if (importing) return;
  importing = true;
  importError = null;
  render();
  try {
    const data = await file.arrayBuffer();
    const result = importCatalogue(data, file.name);
    const context: PlanningContext = {
      id: createContextId(),
      formatId: result.format.id,
      saleName: demo ? "Fictional sale" : result.format.saleName,
      breed: result.format.breed,
      saleDate: demo ? "Demo" : result.format.saleDate,
      sourceFilename: file.name,
      importedAt: result.summary.importedAt,
      lots: result.lots,
      summary: demo ? { ...result.summary, saleName: "Fictional sale", saleDate: "Demo" } : result.summary,
      rules: defaultRules(),
      statuses: {},
      saleMode: "sequential",
      closedThroughLotId: null,
      reopenedLotIds: [],
    };
    state = {
      version: STORAGE_VERSION,
      contexts: [...state.contexts, context],
      activeContextId: context.id,
    };
    persist();
  } catch (error) {
    importError = describeImportFailure(error);
    window.scrollTo({ top: 0, behavior: "smooth" });
  } finally {
    importing = false;
    render();
  }
}

app.addEventListener("pointerdown", (event) => {
  const target = (event.target as HTMLElement).closest<HTMLElement>(
    "[data-action]",
  );
  if (!target) return;
  actionTapPending = true;
  if (actionTapTimer !== undefined) window.clearTimeout(actionTapTimer);
  actionTapTimer = window.setTimeout(() => {
    actionTapTimer = undefined;
    actionTapPending = false;
  }, 1500);
});

app.addEventListener("click", (event) => {
  const target = (event.target as HTMLElement).closest<HTMLElement>(
    "[data-action]",
  );
  if (!target) return;
  actionTapPending = false;
  if (actionTapTimer !== undefined) {
    window.clearTimeout(actionTapTimer);
    actionTapTimer = undefined;
  }
  if (changeRenderTimer !== undefined) {
    window.clearTimeout(changeRenderTimer);
    changeRenderTimer = undefined;
  }
  const action = target.dataset.action;
  const lotId = target.dataset.lot ?? "";

  switch (action) {
    case "demo":
      void handleFile(demoFile(), true);
      return;
    case "dismiss-import-error":
      importError = null;
      render();
      return;
    case "open-close-dialog": {
      render();
      window.requestAnimationFrame(() => {
        const dialog = document.getElementById(
          "close-dialog",
        ) as HTMLDialogElement | null;
        if (dialog && !dialog.open) dialog.showModal();
      });
      return;
    }
    case "close-close-dialog": {
      const dialog = document.getElementById("close-dialog") as HTMLDialogElement | null;
      dialog?.close();
      return;
    }
    case "clear-marker":
      updateContext((context) => {
        context.closedThroughLotId = null;
      });
      return;
    case "reopen-lot":
      updateContext((context) => {
        if (!context.reopenedLotIds.includes(lotId)) {
          context.reopenedLotIds = [...context.reopenedLotIds, lotId];
        }
      });
      return;
    case "undo-reopen":
      updateContext((context) => {
        context.reopenedLotIds = context.reopenedLotIds.filter(
          (id) => id !== lotId,
        );
      });
      return;
    case "set-unavailable":
      updateContext((context) => {
        context.statuses = {
          ...context.statuses,
          [lotId]: { status: "unavailable" },
        };
      });
      return;
    case "set-bought":
      updateContext((context) => {
        context.statuses = {
          ...context.statuses,
          [lotId]: { status: "bought" },
        };
      });
      return;
    case "undo-status":
      updateContext((context) => {
        const next = { ...context.statuses };
        delete next[lotId];
        context.statuses = next;
      });
      return;
    default:
      return;
  }
});

app.addEventListener("input", (event) => {
  const target = event.target as HTMLInputElement;
  const context = currentContext();
  if (!context) return;

  if (target.dataset.rule === "teamSize") {
    setRuleNumber(context, "teamSize", target.value, false);
    persist();
    return;
  }

  const ruleValue = target.dataset.ruleValue as
    | "minPwt"
    | "maxPerSire"
    | undefined;
  if (ruleValue) {
    setRuleNumber(context, ruleValue, target.value, true);
    persist();
    return;
  }

  const reasonLot = target.dataset.reasonLot;
  if (reasonLot) {
    const current = context.statuses[reasonLot];
    if (!current) return;
    const reason = target.value.trim();
    context.statuses = {
      ...context.statuses,
      [reasonLot]: reason
        ? { status: current.status, reason }
        : { status: current.status },
    };
    persist();
  }
});

app.addEventListener("change", (event) => {
  const target = event.target as HTMLInputElement | HTMLSelectElement;

  if (target.matches("[data-import-input]")) {
    const file = (target as HTMLInputElement).files?.[0];
    (target as HTMLInputElement).value = "";
    if (file) void handleFile(file);
    return;
  }

  if (target.matches("[data-context-switch]")) {
    state.activeContextId = (target as HTMLSelectElement).value;
    persist();
    render();
    return;
  }

  if (target.matches("[data-sale-mode]")) {
    updateContext((context) => {
      context.saleMode =
        target.value === "simultaneous" ? "simultaneous" : "sequential";
      if (context.saleMode === "simultaneous") {
        context.closedThroughLotId = null;
      }
    });
    return;
  }

  const rule = target.dataset.rule;
  if (rule === "teamSize") {
    updateContextFromInput((context) => {
      setRuleNumber(context, "teamSize", target.value, false);
    });
    return;
  }

  const toggleRuleName = target.dataset.ruleToggle as
    | "minPwt"
    | "maxPerSire"
    | undefined;
  if (toggleRuleName) {
    updateContext((context) => {
      toggleRule(context, toggleRuleName, (target as HTMLInputElement).checked);
    });
    return;
  }

  const ruleValue = target.dataset.ruleValue as
    | "minPwt"
    | "maxPerSire"
    | undefined;
  if (ruleValue) {
    updateContextFromInput((context) => {
      setRuleNumber(context, ruleValue, target.value, true);
    });
    return;
  }

  const reasonLot = target.dataset.reasonLot;
  if (reasonLot) {
    updateContextFromInput((context) => {
      const current = context.statuses[reasonLot];
      if (!current) return;
      const reason = target.value.trim();
      context.statuses = {
        ...context.statuses,
        [reasonLot]: reason
          ? { status: current.status, reason }
          : { status: current.status },
      };
    });
  }
});

app.addEventListener("submit", (event) => {
  const form = (event.target as HTMLElement).closest<HTMLFormElement>(
    'form[data-form="close-through"]',
  );
  if (!form) return;
  event.preventDefault();
  const select = form.querySelector<HTMLSelectElement>("#close-lot-select");
  const lotId = select?.value ?? "";
  if (!lotId) return;
  const dialog = document.getElementById("close-dialog") as HTMLDialogElement | null;
  dialog?.close();
  updateContext((context) => {
    context.closedThroughLotId = lotId;
  });
});

window.addEventListener("online", render);
window.addEventListener("offline", render);

render();
