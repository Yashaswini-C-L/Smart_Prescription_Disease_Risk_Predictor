# Medicine name standardization

Implemented under backend/services/ddi/standardization.js with Node's built-in test runner. No other team member's service or test convention existed. This task made no database writes and did not run the import. The explicitly requested importer refactor only replaces its search normalization call. Raw CSV fingerprints still match.

## Pipeline and normalization

The shared backend/shared/medicineName.js is used by the service, Medicine validation and snapshot parser. It trims and collapses whitespace, performs Unicode NFKD decomposition, removes combining marks, folds Unicode dash/minus characters to ASCII hyphen and curly quotes to straight quotes, then lowercases. Width-compatible punctuation also folds through NFKD. It preserves ASCII punctuation, digits, parentheses, slash characters and formulation qualifiers. It does not delete punctuation or convert hyphens to spaces.

All 1,939 existing search fields were checked and remain identical under this function. Display names retain source capitalization. No database migration was needed. “  MÉTFORMIN  ” normalizes to “metformin”.

Resolution first checks the complete normalized name. Only if it is absent does the service peel recognizable trailing doses and forms. Units supported are mcg, ug, mg, g, ml, iu and units, optionally with a per-ml or per-l concentration. Forms are tablet(s), capsule(s) and syrup. For “metformin 500mg tablet”, query becomes “metformin” and stripped is ["500mg", "tablet"]. Reported tokens are normalized spellings and original input is also returned. Parenthetical formulations, salts, strain identifiers and slash-separated names remain intact. Unrecognized or leading dose text remains in the query.

An exact normalized result is matched only when unique. Multiple exact results are suggestions. Fuzzy candidates always require confirmation. A brand that happens to resemble a generic spelling cannot be reliably identified as a brand using this dataset alone. Panadol returns not_found in the tests. There is no brand dictionary, inferred mapping or clinical equivalence rule.

## Verified common names

[The reviewed list](../../backend/services/ddi/synonyms.json) is separate from the imported DDInter data. Each target was present exactly once in the local catalog. The links below identify the NLM MeSH records used to check the two names for each substance.

| Alias | DDInter generic name | Official record |
| --- | --- | --- |
| Aspirin | Acetylsalicylic acid | [NLM MeSH D001241](https://meshb.nlm.nih.gov/record/ui?ui=D001241) |
| Paracetamol | Acetaminophen | [NLM MeSH D000082](https://meshb.nlm.nih.gov/record/ui?ui=D000082) |
| Adrenaline | Epinephrine | [NLM MeSH D004837](https://meshb.nlm.nih.gov/record/ui?ui=D004837) |
| Albuterol | Salbutamol | [NLM MeSH D000420](https://meshb.nlm.nih.gov/record/ui?ui=D000420) |

The catalog takes priority. After the existing normalization and dose/form handling, the resolver tries an exact alias only when no catalog entry matches the query. A unique catalog target yields `status: "matched"` and `matchedVia: "synonym"`. Missing or ambiguous targets cannot produce an alias match. Aliases do not chain or participate in fuzzy matching or autocomplete. Spelling suggestions never enter an automatic check.

### Adding an entry

1. Verify the two generic names identify exactly the same substance on an official source. Review the specific terms individually. MeSH also lists brands and salts, so inclusion in a record alone is insufficient. Exclude brands such as Panadol, salts, combination products, related drugs and class names.
2. Confirm the canonical spelling occurs exactly once in the local medicines collection. Ensure the normalized alias is absent from the catalog and distinct from all other aliases.
3. Add one `{ alias, canonical, sourceUrl }` object to the JSON file with the direct evidence URL. Run the backend suite with the approved local catalog. The list test in `backend/tests/ddi/standardization.test.js` verifies every target and its resolved ID.
4. Restart the backend to reload the list and cached catalog. No import or database edit is needed.

## Similarity and ambiguity

Use Levenshtein edit distance with score = 1 - distance / max(input length, candidate length). Scores are unrounded numbers in [0,1]. Fuzzy search requires at least four characters, distance at most two and score at least 0.8. These conservative thresholds limit unrelated candidates and avoid broad matching on short abbreviations. They are engineering choices, not clinically validated thresholds.

Additionally, an entire input followed by a space or opening parenthesis in a source name qualifies as a name-extension suggestion. This supports incomplete qualifiers without merging them. These suggestions use the same score even below 0.8. For example “sodium” yields multiple candidates. Exact source names take precedence, including when both an unqualified and qualified entry exist. Sort by score descending, then display name and ID, and cap at five.

There was no hydrochloride-only omission case in this snapshot to exercise the specific X/X hydrochloride scenario with real records. The generic extension rule covers the behavior, while the test reports this coverage gap explicitly.

## Response contract

normalizeInput(text) is synchronous and returns a string.

resolveMedicine(text) is asynchronous. Every result includes these fields

```typescript
type Medicine = { id: string; genericName: string };
type Base = {
  input: string;
  normalizedInput: string;
  query: string;
  stripped: string[];
};
type Result =
  | (Base & { status: "matched"; medicine: Medicine; matchedVia?: "synonym" })
  | (Base & {
      status: "suggestions";
      candidates: {
        medicine: Medicine;
        score: number;
        reason: "edit_distance" | "name_extension" | "ambiguous_exact";
      }[];
    })
  | (Base & { status: "not_found"; message: string });
```

The not_found message is “No matching generic medicine found. Enter the generic name; brand names are not supported.” Empty input returns not_found.

autocomplete(prefix, limit = 10) is asynchronous and returns Medicine[]. Prefix matches precede substring matches. Each group sorts by normalized name. Empty prefixes return []. Integer limit must be 1–50. Regex metacharacters are escaped literally. The MongoDB implementation uses the existing searchName index for an anchored prefix query and, if needed, an indexed substring scan. Contains matching cannot use a selective prefix range. No new index was created.

resolveMany(list) is asynchronous and returns

```typescript
{
  medicines: Medicine[];
  items: (Result & { index: number; duplicateOf: number | null })[];
}
```

medicines contains unique matched IDs in first-input order. items retains all original inputs and statuses. duplicateOf points to the first matching input's zero-based index. Unconfirmed suggestions never contribute to medicines or deduplication.

Non-string input raises TypeError. Resolution and autocomplete reject normalized inputs longer than 256 characters with RangeError. Invalid limits raise RangeError. resolveMany requires an array of strings. Database errors propagate instead of becoming not_found.

The named service functions lazily cache the list for resolution, and autocomplete queries MongoDB. Restart the process after a future medicine import. The factory createStandardizer supports a supplied list for memory-only tests. It refuses a list whose stored search fields differ from shared normalization.

## Original standardization measurements

The results below predate the four verified synonyms. See [Task 12 verification](../../handoff.md#task-12-verification) for the current suite.

Run from the repository root with the local environment variable. No credentials are stored. Since Task 5, DDI tests require `TEST_MONGODB_URI` and refuse non-local/non-test targets; the historical output below predates that connection-helper change. The import verifier retains its existing `MONGODB_URI` convention.

```powershell
$env:TEST_MONGODB_URI='mongodb://127.0.0.1:27183/smart_risk_ddi_dev'
npm.cmd --prefix backend run ddi:test
$env:MONGODB_URI='mongodb://127.0.0.1:27183/smart_risk_ddi_dev'
npm.cmd --prefix backend run ddi:verify
```

Seven tests passed with zero failures. They cover normalization variants across every medicine, dose stripping, deduplication, unknown inputs, ambiguity, punctuation preservation and autocomplete parity between memory and local MongoDB.

The misspelling sample uses the first 100 alphabetically sorted single-word alphabetic names of length at least five. Each gets one adjacent unequal-character swap, one character deletion and one insertion. This deterministic sample is not a representative clinical study. It yielded 270/300 top-five hits (90%). Swap hits were 70/100, deletion hits 100/100 and insertion hits 100/100. No generated typo auto-matched. The 30 swap misses remain reported below. Swaps commonly cost two Levenshtein edits and fail the relative threshold for shorter names.

The mixed performance test completed 1,000 sequential in-memory lookups in 3086.851 ms (about 3.087 ms each), comprising 500 source names and 500 last-character deletions. This excludes initial database loading and does not measure concurrent API traffic.

### Actual test output

```text
> ddi:test
> node --test tests/ddi/standardization.test.js

Confirmed local database: smart_risk_ddi_dev
Salt-only omission case present: false
✔ every existing search field remains unchanged (5.1636ms)
✔ case, whitespace, accents, Unicode and punctuation variants (24.7772ms)
✔ dose and form stripping, duplicates and preserving qualifiers (15.5207ms)
✔ unrecognized inputs and ambiguity (97.0405ms)
TYPO_RESULTS {"swap":{"total":100,"hit":70,"exact":0,"rate":0.7,"missed":[{"name":"abacavir","typo":"aabcavir","status":"not_found"},{"name":"abarelix","typo":"aabrelix","status":"not_found"},{"name":"abatacept","typo":"aabtacept","status":"not_found"},{"name":"abciximab","typo":"acbiximab","status":"not_found"},{"name":"acarbose","typo":"aacrbose","status":"not_found"},{"name":"acitretin","typo":"aictretin","status":"not_found"},{"name":"acyclovir","typo":"aycclovir","status":"not_found"},{"name":"adapalene","typo":"aadpalene","status":"not_found"},{"name":"adenosine","typo":"aednosine","status":"not_found"},{"name":"afatinib","typo":"aaftinib","status":"not_found"},{"name":"alectinib","typo":"aelctinib","status":"not_found"},{"name":"alefacept","typo":"aelfacept","status":"not_found"},{"name":"alfuzosin","typo":"afluzosin","status":"not_found"},{"name":"aliskiren","typo":"ailskiren","status":"not_found"},{"name":"alosetron","typo":"aolsetron","status":"suggestions"},{"name":"alpelisib","typo":"aplelisib","status":"not_found"},{"name":"alteplase","typo":"atleplase","status":"not_found"},{"name":"alvimopan","typo":"avlimopan","status":"not_found"},{"name":"amikacin","typo":"aimkacin","status":"not_found"},{"name":"amiloride","typo":"aimloride","status":"not_found"},{"name":"amoxapine","typo":"aomxapine","status":"not_found"},{"name":"amrinone","typo":"arminone","status":"not_found"},{"name":"anakinra","typo":"aankinra","status":"not_found"},{"name":"apixaban","typo":"aipxaban","status":"not_found"},{"name":"aprotinin","typo":"arpotinin","status":"not_found"},{"name":"ardeparin","typo":"adreparin","status":"not_found"},{"name":"articaine","typo":"atricaine","status":"not_found"},{"name":"asenapine","typo":"aesnapine","status":"not_found"},{"name":"atenolol","typo":"aetnolol","status":"not_found"},{"name":"atropine","typo":"artopine","status":"not_found"}]},"drop":{"total":100,"hit":100,"exact":0,"rate":1,"missed":[]},"insert":{"total":100,"hit":100,"exact":0,"rate":1,"missed":[]}}
1000_LOOKUPS_MS 3086.851
✔ autocomplete database and memory ordering, limits and literal punctuation (69.3828ms)
✔ programmatic misspellings, measured without a target rate (2295.588ms)
✔ 1000 lookups timing, 500 exact plus 500 typo inputs (3087.4673ms)
ℹ tests 7
ℹ suites 0
ℹ pass 7
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 6607.5558
```

### Read-only verification after refactor

```text
> ddi:verify
> node scripts/ddi/verify.js

Confirmed local database: smart_risk_ddi_dev
Medicines 1939 PASS
Missing or mismatched medicines 0 PASS
Interaction documents 160235 PASS
Unique pairs 160235 PASS
Duplicate or reversed copies 0 PASS
Noncanonical or self pairs 0 PASS
Dangling pairs 0 PASS
Pair or provenance mismatches 0 PASS
Missing CSV pairs 0 PASS
major 26914 PASS
moderate 96675 PASS
minor 6833 PASS
unknown 29813 PASS
Medicine index _id 1 PASS
Medicine index searchName 1 PASS
DrugInteraction index medicineA,medicineB 1 PASS
ddinter_downloads_code_A.csv#2081 DDInter1099 | Loxapine | DDInter652 | Epinephrine | Moderate 1 PASS
ddinter_downloads_code_R.csv#4270 DDInter343 | Cetirizine | DDInter760 | Fluphenazine | Moderate 1 PASS
ddinter_downloads_code_A.csv#34494 DDInter1881 | Troglitazone | DDInter1492 | Ponatinib | Moderate 1 PASS
ddinter_downloads_code_L.csv#21520 DDInter485 | Daunorubicin | DDInter438 | Conivaptan | Moderate 1 PASS
ddinter_downloads_code_L.csv#16281 DDInter74 | Aminophylline | DDInter281 | Canakinumab | Moderate 1 PASS
Elapsed seconds: 3.934
```

## Limitations and future sources

Only the reviewed generic synonyms above are supported. Brands remain unsupported. Unknown branded inputs cannot universally be distinguished from misspelled generics without a trustworthy brand vocabulary. Fuzzy suggestions are spelling candidates only. They do not establish ingredient equivalence. Dose parsing deliberately covers only recognizable suffixes, and the threshold misses some transpositions.

[NLM RxNorm](https://www.nlm.nih.gov/research/umls/rxnorm/overview.html) is a legitimate future source for normalized clinical drug names and branded/generic relationships. Check access terms, source-specific restrictions, identifier mappings and geographic coverage before adding it. RxNorm is not used by this resolver.

No decision is required to use the current service for generic-name confirmation. Broader brand recognition and additional stripping patterns would require a later scoped change.

