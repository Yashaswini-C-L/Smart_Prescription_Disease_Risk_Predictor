# MongoDB design for DDInter

Design only. Both examples derive from [file A](../../data/raw/ddinter/ddinter_downloads_code_A.csv), line 2, with the header counted as line 1. See [inspection and checksums](03-data-inspection.md) and [license notes](02-license-notes.md). The proposed fields below distinguish CSV values from derived keys and provenance.

## Medicines

| Field | BSON type | Rule |
|---|---|---|
| _id | String | Use the exact DDInter source ID from either side as the medicine key. |
| genericName | String | Use the single observed source name for that ID, trimmed with original casing and qualifiers preserved. This is the project's standard display name. Formal generic status is unverified. |
| searchName | String | Use the shared normalizeInput function documented in 06-name-standardization.md. Task 4 adds Unicode, accent, dash and quote folding. All existing stored values remain identical, verified against the local database. Keep punctuation and formulation qualifiers. |

No synonyms or brand fields are populated. Omit them until a verified mapping is available. Do not merge different IDs on name similarity.

```json
{
  "_id": "DDInter1",
  "genericName": "Abacavir",
  "searchName": "abacavir"
}
```

The unique default `_id` index resolves source IDs and references. Add a nonunique ascending index on `searchName` for normalized equality and anchored prefix searches. Avoid assuming future names are unique.

## DrugInteractions

| Field | BSON type | Rule |
|---|---|---|
| medicineA, medicineB | String references to Medicines._id | Require both to exist and differ. Sort the full ID strings in ascending binary order on both storage and lookup. Require medicineA < medicineB under simple collation. |
| severity | String | Task 3 requires lowercase storage. Map Major, Moderate, Minor and Unknown to major, moderate, minor and unknown respectively. Reject other or blank labels. |
| source | String | DDInter, derived from source identity. |
| sourceVersion | String | SHA-256 of the lowercase file hashes joined by a slash in A, B, D, H, L, P, R, V order (ASCII, no trailing newline). This identifies the exact local snapshot. No release value exists in the CSVs. |

The raw line lists Naltrexone first and Abacavir second. Canonical ordering reverses them. MongoDB may generate its own interaction _id, omitted here.

```json
{
  "medicineA": "DDInter1",
  "medicineB": "DDInter1263",
  "severity": "moderate",
  "source": "DDInter",
  "sourceVersion": "be2278c7d472e0a04babd3df7d0f1585e69f473efbab034387147a608f83003a"
}
```

Use a unique ascending compound index on `(medicineA, medicineB)` for exact pair lookup and duplicate prevention in a single active snapshot. The ordering rule must be enforced alongside uniqueness. Collapse identical category copies. Hold conflicting values for review. A new snapshot must receive a different version key if any file changes.

A matched record with `unknown` means severity is unspecified. Omit `description` from every document and display “No description available.” For two recognized medicines with no matching record, display “No interaction found in this database. Interactions may still exist.” Unrecognized medicines or failed checks should report an incomplete check.
