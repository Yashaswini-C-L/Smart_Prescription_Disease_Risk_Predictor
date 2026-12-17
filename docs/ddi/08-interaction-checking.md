# DDI interaction checking — Task 5

Implemented and tested 15 December 2026 in `team-repo`, branch `member3-drug-interaction`.

## Scope and conventions

The existing combined backend is CommonJS. The new module is `backend/services/ddi/interactionChecking.js`, beside `standardization.js`; it uses the existing Medicine and DrugInteraction models. No routes, controllers, frontend, server, auth, connection configuration, import code, dependencies or database contents were changed. No new collection is defined. The checker performs reads and keeps no request state.

Tests are in `backend/tests/ddi/interactionChecking.test.js`. Both DDI test suites use the new `connectTestDatabase.js` helper and only `TEST_MONGODB_URI`. The helper disables Mongoose automatic collection and index creation before model loading. It accepts only a loopback MongoDB host, a database ending in `_dev` or `_test`, and no query options. There is no fallback to the application connection string.

## Pipeline, limits and confirmed IDs

`checkInteractionsByIds(medicineIds)` accepts an array of exact string DDInter IDs, not names or MongoDB ObjectIds. The caller must supply IDs selected/confirmed earlier; an ID cannot itself prove user confirmation. Objects, numbers, whitespace-padded IDs and malformed IDs are rejected, not coerced.

The function removes duplicate IDs, sorts the distinct IDs in binary lexicographic order, requires 2–20 medicines, and checks that every ID exists. Twenty limits the quadratic work and response size to 190 pairs, since n(n−1)/2 = 190. The limit applies after deduplication. A previously unknown but syntactically valid ID is an error.

All pairs use `DrugInteraction.canonicalPair`, the same helper used by the import. This orders string IDs, not their numeric suffixes. Checked medicines and pairs follow canonical order; interactions sort major, moderate, minor, unknown, with canonical pair order breaking ties. Reversing the input or repeating IDs produces an identical result.

A dataset sentinel read checks that the collection is populated and the first record has the approved source/version. Returned interactions are also validated for source, version, severity and duplicate keys. Missing/mismatched snapshots reject the operation instead of reporting no records. This is not a complete per-request integrity scan: the import verifier remains responsible for completeness and consistency across the full reference dataset.

## Exact service request and response shapes

These are JavaScript function contracts, not HTTP endpoints or the future HTTP response envelope.

```typescript
checkInteractionsByIds(medicineIds: string[]): Promise<InteractionCheck>
checkInteractionsByNames(inputs: string[]): Promise<NameCheck>

type Medicine = { id: string; genericName: string };
type Severity = "major" | "moderate" | "minor" | "unknown";
type RecordedMessage =
  | "interaction recorded in this database"
  | "recorded, severity not classified";
type Interaction = {
  medicineA: Medicine;
  medicineB: Medicine;
  severity: Severity;
  descriptionAvailable: false;
  description: null;
  message: RecordedMessage;
};
type PairChecked = {
  medicineA: Medicine;
  medicineB: Medicine;
} & (
  | { status: "recorded"; severity: Severity; message: RecordedMessage }
  | {
      status: "no_record";
      severity: null;
      message: "no interaction found in this database";
    }
);
type InteractionCheck = {
  checkedMedicines: Medicine[];
  interactions: Interaction[];
  summary: { major: number; moderate: number; minor: number; unknown: number };
  totalPairsChecked: number;
  noRecordPairCount: number;
  pairsChecked: PairChecked[];
  metadata: {
    source: "DDInter";
    datasetVersion: string;
    citation: string;
  };
  disclaimer: string;
};

type ResolutionBase = {
  input: string;
  normalizedInput: string;
  query: string;
  stripped: string[];
};
type ResolutionItem = ResolutionBase & {
  index: number;
  duplicateOf: number | null;
} & (
  | { status: "matched"; medicine: Medicine }
  | {
      status: "suggestions";
      candidates: {
        medicine: Medicine;
        score: number;
        reason: "edit_distance" | "name_extension" | "ambiguous_exact";
      }[];
    }
  | { status: "not_found"; message: string }
);
type Resolution = { medicines: Medicine[]; items: ResolutionItem[] };
type NameCheck = {
  status: "complete" | "partial" | "not_checked";
  requiresConfirmation: boolean;
  message: string;
  resolution: Resolution;
  unresolvedItems: ResolutionItem[]; // suggestions/not_found only
  check: InteractionCheck | null;
  disclaimer: string;
};
```

All listed fields are present; there are no timestamps, persistence IDs, patient identifiers or invented mechanism text. `summary` counts recorded interactions only. Its total plus `noRecordPairCount` equals `totalPairsChecked`. `pairsChecked` includes every unique pair, including those with no record.

`metadata.datasetVersion` is the imported snapshot hash (not a download date):

```text
be2278c7d472e0a04babd3df7d0f1585e69f473efbab034387147a608f83003a
```

`metadata.citation` copies the suggested academic citation from [license notes](02-license-notes.md), including punctuation:

> Tian Y, et al. DDInter 2.0: an enhanced drug interaction resource with expanded data coverage, new interaction types, and improved user interface. Nucleic Acids Research. 2025, 53(D1), D1356–D1362. https://doi.org/10.1093/nar/gkae726

That document's attribution, source/license links and redistribution conditions continue to apply; the academic citation alone does not replace them.

For example, the tested request `checkInteractionsByIds(["DDInter1", "DDInter10"])` checks Abacavir and Acamprosate. Its interactions are empty, all four summary counts are zero, `totalPairsChecked` and `noRecordPairCount` are both 1, and the pair has `status: "no_record"`, `severity: null` and the exact no-record wording. Both names and IDs came from the local catalog and this absence was checked against the raw CSV snapshot.

## Names wrapper and incomplete results

The wrapper calls the existing `resolveMany(inputs)` unchanged. Only items with `status: "matched"` supply IDs. Suggestion IDs never enter the interaction query. Duplicate matches remain visible in `resolution.items` with their original zero-based `duplicateOf`, while the actual check deduplicates IDs.

| Condition | status | requiresConfirmation | check | Exact message |
| --- | --- | --- | --- | --- |
| At least two distinct matches, nothing unresolved | complete | false | InteractionCheck | All inputs matched. Interaction check completed. |
| At least two distinct matches, some unresolved | partial | true | InteractionCheck for matched medicines only | Some inputs need confirmation. Only matched medicines were checked. |
| Fewer than two distinct matches, some unresolved | not_checked | true | null | Some inputs need confirmation. At least 2 distinct matched medicines are required to check interactions. |
| Fewer than two distinct matches, nothing unresolved | not_checked | false | null | At least 2 distinct matched medicines are required to check interactions. |

`unresolvedItems` retains complete resolution results and their original indices in input order. It is empty for all-matched input. A `not_found` item needs correction or a generic name, rather than confirmation of a nonexistent suggestion. A partial result says nothing about excluded medicines or their possible interactions. Even if its matched subset has no recorded interactions, the whole input must not be presented as fully checked.

The unchanged normalization/dose stripping and score thresholds are documented in [name standardization](06-name-standardization.md). Stripped tokens remain visible in `resolution.items[].stripped`. The wrapper delegates exact common-name matches to the shared resolver. It adds no brand mapping or dosage reasoning.

Source identities remain intact: the tested real names Calcitriol, Calcitriol (topical), Salicylic acid (sodium), and Human botulinum neurotoxin A/B immune globulin remain four medicines. Parentheses, salt qualifiers, slashes and names resembling combinations are not split or merged. An exact unqualified source name remains its own match. Incomplete names can produce suggestions under the existing resolver; these require user confirmation. No hydrochloride-only omission example exists in the inspected snapshot, so that specific real-data case remains untested.

## Errors

Service validation failures reject the promise with `InteractionCheckError`, carrying `name: "InteractionCheckError"`, `code`, `message`, and `details`. No HTTP status is assigned here.

| code | Exact message | details |
| --- | --- | --- |
| INVALID_MEDICINE_IDS | Expected an array of confirmed medicine IDs. | {} |
| INVALID_MEDICINE_ID | Each medicine ID must be an exact DDInter ID string. | {} |
| TOO_FEW_MEDICINES | At least 2 distinct medicines are required. | {} |
| TOO_MANY_MEDICINES | At most 20 distinct medicines are allowed. | {} |
| MEDICINE_NOT_FOUND | Some medicine IDs are absent from the medicine catalog. | { missingIds: string[] }, canonical order |
| DATASET_UNAVAILABLE | The interaction reference dataset is unavailable. | {} |
| DATASET_MISMATCH | The interaction reference snapshot differs from the approved dataset. | {} |
| DATASET_MISMATCH | An interaction record failed reference-data validation. | {} |

The names wrapper retains the resolver's TypeError for non-array/non-string input and RangeError for normalized strings exceeding 256 characters. Empty name arrays return `not_checked`; more than 20 distinct matched medicines raise TOO_MANY_MEDICINES. Database/driver errors propagate; they never become no-record responses.

## Wording rules

Unknown severity is a recorded interaction whose severity is not classified. Its message is exactly **recorded, severity not classified**. It stays in its own summary category and must not be relabeled minor or safe. Sorting it last does not mean it carries less risk.

Every absent pair uses exactly **no interaction found in this database**. Absence does not establish safety.

Every ID response and every names-wrapper response includes this fixed disclaimer:

> Database coverage is limited. This is not medical advice. Consult a doctor or pharmacist. Never stop a medicine without professional advice.

Every recorded interaction has `descriptionAvailable: false` and `description: null`. The generic recorded/unknown messages describe database status only, not a clinical mechanism, recommendation or explanation.

## Query and actual explain evidence

One medicine lookup uses the existing `_id` index. The sentinel is a separate sorted `findOne` read. All interaction pairs are fetched in one query:

```javascript
DrugInteraction.find({ $or: pairs })
  .select({ _id: 0, medicineA: 1, medicineB: 1,
            severity: 1, source: 1, sourceVersion: 1 })
  .collation({ locale: "simple" })
  .hint({ medicineA: 1, medicineB: 1 })
  .lean();
```

Each element of `pairs` is `{ medicineA, medicineB }` in the import's canonical order. The explicit hint requires the existing unique compound index; it does not create an index. Simple collation matches the import's binary ordering and the existing index.

The test captured the actual filter/options passed by the service to the MongoDB driver and ran `explain("executionStats")` with those same arguments. This is measured evidence, not a proposed plan:

```json
{
  "queryPairs": 190,
  "hint": {
    "medicineA": 1,
    "medicineB": 1
  },
  "collation": {
    "locale": "simple"
  },
  "winningPlanStages": {
    "PROJECTION_SIMPLE": 1,
    "FETCH": 1,
    "OR": 1,
    "IXSCAN": 190
  },
  "indexNames": [
    "medicineA_1_medicineB_1"
  ],
  "nReturned": 13,
  "totalKeysExamined": 13,
  "totalDocsExamined": 13,
  "executionTimeMillis": 5
}
```

The winning tree was PROJECTION_SIMPLE → FETCH → OR → 190 IXSCAN branches on `medicineA_1_medicineB_1`; there was no COLLSCAN. The first 20 catalog IDs yielded 13 records and 177 absent pairs. The pair query examined 13 index keys and 13 documents. These are observed values for this sample, not performance guarantees for other medicine sets.

## Reproduction and results

Run from `team-repo/backend`, with the already-populated isolated local development database running:

```powershell
$env:TEST_MONGODB_URI='mongodb://127.0.0.1:27183/smart_risk_ddi_dev'
node --test tests/ddi/*.test.js
```

This exact command passed **19 tests: 12 interaction tests and 7 existing standardization tests**, zero failures, in 4059.7582 ms according to the Node runner. No application/shared database was used. The configured local port is a development test example, not a committed application setting.

Five real records per severity were selected deterministically by stored _id and cross-checked against CSV row names, IDs, severity and snapshot version: major 5, moderate 5, minor 5, unknown 5; **20 total, zero mismatches**. Header is record 1. These samples are validation examples, not a representative clinical evaluation.

| Severity | Canonical medicine A | Canonical medicine B | Raw file | Record |
| --- | --- | --- | --- | --- |
| major | DDInter58 | DDInter582 | ddinter_downloads_code_A.csv | 4 |
| major | DDInter138 | DDInter582 | ddinter_downloads_code_A.csv | 6 |
| major | DDInter270 | DDInter582 | ddinter_downloads_code_A.csv | 7 |
| major | DDInter271 | DDInter582 | ddinter_downloads_code_A.csv | 8 |
| major | DDInter273 | DDInter582 | ddinter_downloads_code_A.csv | 9 |
| moderate | DDInter1 | DDInter1263 | ddinter_downloads_code_A.csv | 2 |
| moderate | DDInter1 | DDInter1348 | ddinter_downloads_code_A.csv | 3 |
| moderate | DDInter1016 | DDInter1019 | ddinter_downloads_code_A.csv | 20 |
| moderate | DDInter1019 | DDInter1123 | ddinter_downloads_code_A.csv | 29 |
| moderate | DDInter1164 | DDInter582 | ddinter_downloads_code_A.csv | 30 |
| minor | DDInter112 | DDInter582 | ddinter_downloads_code_A.csv | 5 |
| minor | DDInter380 | DDInter582 | ddinter_downloads_code_A.csv | 15 |
| minor | DDInter393 | DDInter582 | ddinter_downloads_code_A.csv | 16 |
| minor | DDInter416 | DDInter582 | ddinter_downloads_code_A.csv | 17 |
| minor | DDInter513 | DDInter582 | ddinter_downloads_code_A.csv | 18 |
| unknown | DDInter1675 | DDInter839 | ddinter_downloads_code_A.csv | 41602 |
| unknown | DDInter1231 | DDInter839 | ddinter_downloads_code_A.csv | 41603 |
| unknown | DDInter1622 | DDInter839 | ddinter_downloads_code_A.csv | 41604 |
| unknown | DDInter1018 | DDInter507 | ddinter_downloads_code_A.csv | 41605 |
| unknown | DDInter1675 | DDInter507 | ddinter_downloads_code_A.csv | 41606 |

Validation covered reversed order, duplicates, malformed and nonexistent IDs, fewer than two distinct medicines, more than twenty, mixed severity ordering, 1/3/45/190 pairs for 2/3/10/20 medicines, absent pairs, partial resolution, salts/formulations, and query-plan index use. Missing/wrong snapshot metadata and a database read error were simulated through temporary method mocks, without inserting or editing records.

Before and after checks found 1,939 medicines and 160,235 interaction documents; the collection-name list was unchanged. Automatic collection/index creation was disabled. Raw files were only read by the existing snapshot parser.

The final 20-medicine timing was **7.984 ms** for the entire ID service call (medicine lookup, dataset sentinel, pair lookup and result assembly). It was a single warm local run, excludes connection establishment, and does not characterize concurrent traffic. Existing typo regression results remained 270/300 top-five hits (90%): swaps 70/100, deletions 100/100, insertions 100/100. The existing 30 swap misses remain a limitation, not new test failures. One thousand existing standardization lookups took 2226.400 ms in this run.

### Literal catalog pair observations

| Requested literal names | Observation from this snapshot |
| --- | --- |
| Warfarin / Aspirin | Aspirin is absent from literal catalog searches. The resolver now maps it to Acetylsalicylic acid before checking the pair. |
| Warfarin / Acetylsalicylic acid | DDInter1951 / DDInter20: recorded, major. |
| Metformin / Cimetidine | DDInter1164 / DDInter380: recorded, moderate. |
| Simvastatin / Clarithromycin | DDInter1675 / DDInter393: recorded, major. |

These historic direct catalog queries bypassed the resolver. The Task 12 regression test confirms that both spellings now produce the same interaction through prescription analysis. Observations are database results only; no expectations were changed to fit clinical knowledge.

### Actual test-output excerpts

The verbose CSV evidence is tabulated above and the unchanged typo-miss list remains in document 06. The following lines are copied from the final run:

```text
✔ five real records per severity match their raw CSV values (1815.0913ms)
✔ input order and duplicates give identical canonical results (18.547ms)
✔ mixed severities sort major, moderate, minor, then unknown (6.3116ms)
✔ unavailable or mismatched snapshots and database errors never become no-record results (6.1306ms)
NO_RECORD_PAIR {"medicineA":{"id":"DDInter1","genericName":"Abacavir"},"medicineB":{"id":"DDInter10","genericName":"Acamprosate"},"status":"no_record","severity":null,"message":"no interaction found in this database"}
✔ pair absent from the source and database has explicit no-record wording (5.3708ms)
✔ reject invalid IDs, missing IDs, too few and too many distinct medicines (6.0073ms)
PAIR_COUNTS [{"medicines":2,"pairs":1},{"medicines":3,"pairs":3},{"medicines":10,"pairs":45},{"medicines":20,"pairs":190}]
✔ 2, 3, 10 and 20 medicines produce every unique pair exactly once (21.7772ms)
✔ names wrapper checks matched IDs and exposes unresolved inputs and partial checks (50.6852ms)
✔ salt, route and slash-containing names retain their source identities (4.3346ms)
LITERAL_PAIR_REPORT [{"names":["Warfarin","Aspirin"],"missingNames":["Aspirin"]},{"names":["Warfarin","Acetylsalicylic acid"],"ids":["DDInter1951","DDInter20"],"status":"recorded","severity":"major"},{"names":["Metformin","Cimetidine"],"ids":["DDInter1164","DDInter380"],"status":"recorded","severity":"moderate"},{"names":["Simvastatin","Clarithromycin"],"ids":["DDInter1675","DDInter393"],"status":"recorded","severity":"major"}]
✔ literal well-known name pairs report only source records (10.6617ms)
✔ actual 190-pair service query uses the existing compound index (24.8058ms)
TWENTY_MEDICINE_PERFORMANCE {"milliseconds":7.984,"checked":190,"recorded":13,"noRecord":177}
✔ 20-medicine end-to-end service timing (8.3012ms)
Salt-only omission case present: false
✔ every existing search field remains unchanged (58.1597ms)
✔ case, whitespace, accents, Unicode and punctuation variants (13.877ms)
✔ dose and form stripping, duplicates and preserving qualifiers (9.2711ms)
✔ unrecognized inputs and ambiguity (34.2638ms)
1000_LOOKUPS_MS 2226.400
✔ autocomplete database and memory ordering, limits and literal punctuation (40.9748ms)
✔ programmatic misspellings, measured without a target rate (1286.896ms)
✔ 1000 lookups timing, 500 exact plus 500 typo inputs (2226.893ms)
ℹ tests 19
ℹ suites 0
ℹ pass 19
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 4059.7582
```

## Limitations and decisions

The snapshot has severity-only reference records, with no descriptions, brands or synonyms. Checks are pairwise and do not reason about dosage, timing, diagnoses, patient-specific factors or interactions involving more than two medicines. No medicine is inferred from a probable identity. The names resolver retains its existing catalog cache; restart it after any future approved catalog update.

The checker assumes the verified snapshot is immutable while serving a request; the sentinel cannot detect arbitrary missing records or concurrent reference-data changes. A future approved dataset replacement must update the pinned version and rerun import verification. Current tests sample twenty severity records and exercise service behavior; they do not constitute clinical validation.

No blocking decision is needed for this implementation. The 20-distinct-medicine limit and partial-check contract are documented for review before API work. Commits remain local; nothing was pushed. Task 6 has not started.

## Verified names in saved prescriptions

See the [approved names and maintenance steps](06-name-standardization.md#verified-common-names). A synonym adds `matchedVia: "synonym"` and `alias` (the trimmed saved input) to the corresponding `medicinesInvolved[]` entry in history and summary responses. The canonical `id` and `genericName` stay unchanged. For example, the card shows “Aspirin (checked as Acetylsalicylic acid)”. Pair objects still use the two catalog names.

Alias and canonical entries share one ID within a prescription. The first alias in sorted input order supplies the note, including when fewer than two IDs remain. Two prescriptions with one ID each are never combined. No brand translation or suggestion is accepted. Unknown severity remains a separate recorded category.

## Task 10A — independent prescriptions

backend/services/ddi/prescriptionAnalysis.js exports three CommonJS functions. The source selects authorized saved records. Dates are passed through without inferring treatment duration. Interactions across different prescriptions are not detected.

- await analyzePrescription({ id, date, medicines: [{ name, medicineId? }] }) returns one Analysis. Supplied IDs take precedence. A malformed ID throws and a missing catalog ID remains not_found without name fallback. Names alone use resolveMedicine. Only exact matches or confirmed catalog IDs enter checkInteractionsByIds. Deduplication and ordering use the ID within one prescription.
- await analyzePrescriptions(list) returns Analysis[] in input order. Each item gets a separate check. Invalid inputs or reference failures propagate to the caller.
- summarizeAnalyses(results) returns Summary synchronously. prescriptionsAnalyzed counts complete and partial checks. prescriptionsWithInteractions counts checked prescriptions with any record, including unknown. prescriptionsNotChecked counts skipped prescriptions. severityTotals sums major, moderate, minor and unknown occurrences. The same pair in two prescriptions counts twice. highestSeverity uses the highest classified level, unknown for unknown-only results and null for no recorded interaction. prescriptions retains all results.

Analysis contains id, date, medicinesInvolved (unique catalog matches with id and genericName), interactions (existing pair objects with both names, severity, descriptionAvailable false and description null), notChecked (unresolved resolver items or { input, medicineId, status: 'not_found' }), status, message, notice, title, section, medicinesLabel, advice and disclaimer. Checked results also include explanation and recommendation, null without hits. Display the notice and exclusions alongside a partial result. No-record wording applies only to checked pairs.

Statuses are complete, partial (excluded entries), not_enough_medicines (under two distinct matches) and review_required (over 20). Both skipped states have empty interactions. Never truncate or interpret an unchecked prescription as a negative finding. The text object centralizes prescription wording. Unknown displays “Recorded, severity not classified.”

Local verification on 16 December 2026 used the loopback TEST_MONGODB_URI. Seven prescription tests passed, including a real major pair split across two prescriptions, reversal, exclusions, missing IDs, duplicate labels, limits and no-record handling. The aggregate fixture checked five prescriptions with hits and skipped one. Counts were major 2, moderate 1, minor 1 and unknown 1. Command monitoring detected no writes from analysis and the console spy test detected no output. The existing HTTP suite separately manages a temporary user fixture.

## Task 11 — selection and scope

Each saved prescription is analyzed independently for the selected active patient profile. Interactions across different prescriptions are not detected. No medicines are pooled across people. Saved is not the same as currently taken. Only generic names are supported. Brand names are not matched. There is no brand-to-generic mapping. Unrecognized and ambiguous names are shown as “not checked”. Only exact standardized matches enter pair checks. DDInter provides severity only, with no descriptions.

The single inclusion rule is `prescriptionFilter(accountOwnerId, patientProfileId)` in `backend/services/ddi/prescriptionSource.js`. Both history and summary use this filter for counts and reads. Keep both ownership predicates mandatory. If a reliable active-status field is agreed later, add the eligibility predicate there. Never infer activity from the record date or free-text duration.

The saved path passes only names to the existing analysis functions. The optional confirmed-ID input remains a service capability. See [HTTP limits](09-api.md).
