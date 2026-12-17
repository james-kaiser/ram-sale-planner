# Ram sale planner

A mobile web app for choosing a team of rams during an auction. When a lot sells to someone else, the buyer can immediately see the next eligible choice and whether enough lots remain.
![Example of a fictional sale](demo.png)


## Run a fictional sale

Use Node.js 24 with npm. From this directory:

```sh
npm ci
npm run dev
```

Open the local URL and select **Try a fictional sale**. The browser creates an Excel workbook with 24 invented lots, including one withdrawal. It goes through the same import path as a real catalogue.

1. Set a team size of eight. Enable the minimum post-weaning weight (PWT) and a maximum of two purchases per sire.
2. Mark a recommended lot unavailable. Its replacement appears immediately.
3. Mark a different lot bought. Tighten the rules and watch how purchases affect the remaining slots. Undo a decision or reopen a passed lot.

The page can keep working after connectivity drops. Reloading needs the app to be served again. Workbooks are parsed locally and planning state persists in browser storage on that origin. Clear site data to remove saved sales.

## Where decisions happen

- [Importer](src/catalogue.ts) recognises three specific White Suffolk worksheet layouts (Coronga, Felix and Trigger Vale). It handles mixed breeds, withdrawn rows, missing values and duplicate lot numbers. Layouts may change between sales.
- [Planner](src/planner.ts) keeps purchases fixed and uses catalogue order to close past lots. It filters remaining candidates and ranks them by the Terminal Carcase Production (TCP) index, counting purchases towards the sire cap. Lot order and merit order are distinct.
- [Storage](src/storage.ts) keeps sale contexts separate. [UI](src/main.ts) renders the plan and handles sale-day changes.

The ranking is greedy. It does not optimise price, assess whole pedigrees or place bids. Verify catalogue figures before relying on them.

## Tests

```sh
npm test
npm run build
npm run test:e2e
```

The browser test uses installed Google Chrome at a phone-sized viewport. It exercises replanning offline, restoring purchases after a reload and undo. Tests use generated workbooks so no seller files are needed. Use `npm run verify` to run all checks.

The pinned [SheetJS CE 0.20.3 package](https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz) is included under [Apache 2.0](vendor/SheetJS-LICENSE.txt) in vendor/. The lockfile records its integrity hash.
