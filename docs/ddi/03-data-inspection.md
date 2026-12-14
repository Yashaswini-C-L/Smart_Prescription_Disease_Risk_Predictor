# DDInter CSV inspection

Downloaded 14 December 2026 from the [official DDInter 2.0 download page](https://ddinter2.scbdd.com/download/). [Attribution and license](02-license-notes.md) apply. The eight original files remain unchanged under `data/raw/ddinter/`. The combined 13,134,657 bytes justify excluding raw data from Git for size. The license permits conditional sharing.

**The exports contain names, IDs and severity only.** There are no descriptions, mechanisms, management instructions, citations, aliases, separate brand names, external IDs or release fields. Website coverage cannot be inferred from this snapshot.

## File inventory

Each file parsed as comma-separated text using UTF-8 with optional BOM handling. Counts exclude the header. All records had the same five fields. Sizes are bytes.

| File | Bytes | Rows | Major | Moderate | Minor | Unknown |
|---|---:|---:|---:|---:|---:|---:|
| ddinter_downloads_code_A.csv | 3343434 | 56367 | 4906 | 33057 | 3637 | 14767 |
| ddinter_downloads_code_B.csv | 867726 | 15140 | 2739 | 7359 | 800 | 4242 |
| ddinter_downloads_code_D.csv | 1520704 | 25681 | 2314 | 13519 | 2015 | 7833 |
| ddinter_downloads_code_H.csv | 705088 | 11727 | 1203 | 7051 | 707 | 2766 |
| ddinter_downloads_code_L.csv | 3885702 | 65389 | 15915 | 39985 | 2076 | 7413 |
| ddinter_downloads_code_P.csv | 317460 | 5492 | 1278 | 3270 | 278 | 666 |
| ddinter_downloads_code_R.csv | 1793766 | 30563 | 2617 | 19675 | 1138 | 7133 |
| ddinter_downloads_code_V.csv | 700777 | 12024 | 2924 | 6451 | 287 | 2362 |
| All raw rows | 13134657 | 222383 | 33896 | 130367 | 10938 | 47182 |
| Distinct unordered ID pairs | — | 160235 | 26914 | 96675 | 6833 | 29813 |

## Columns and real values

CSV types below describe how to interpret the text. Examples come from file A, counting its header as line 1. The ID and name examples use lines 2–4. Level uses lines 2, 4 and 5.

| Header | Type | Example | Example | Example |
|---|---|---|---|---|
| DDInterID_A | String ID | DDInter1263 | DDInter1 | DDInter58 |
| Drug_A | String | Naltrexone | Abacavir | Aluminum hydroxide |
| DDInterID_B | String ID | DDInter1 | DDInter1348 | DDInter582 |
| Drug_B | String | Abacavir | Orlistat | Dolutegravir |
| Level | Categorical string | Moderate | Major | Minor |

## Identity and quality

- Both sides together contain 1,939 distinct IDs matching `DDInter` followed by digits. Each maps to one exact spelling and capitalization. Each trimmed lowercase name maps to one ID. No blank fields, outer whitespace, repeated internal spaces in names or self-pairs were found.
- No spelling variants were observed within an ID. The files alone cannot establish whether every spelling is correct or whether different IDs are clinical synonyms. Preserve qualifiers such as those in `Calcitriol` and `Calcitriol (topical)`.
- Of 160,235 pairs, 116,409 occur once and 43,826 recur across files. There are 62,148 excess copies. The counts of pairs occurring twice through six times are 32,783, 5,467, 4,028, 1,393 and 155 respectively. No pair repeats within a file.
- No pair appears in both orientations. All duplicate rows agree on names and severity. For example, file A line 7 and file V line 4 both list DDInter270 then DDInter582 with Level Major. File A lines 2 and 3 show that DDInter1 can occur on either side.
- Unknown is an explicit recorded value. Keep it distinct from a missing pair. The raw totals overcount coverage if category overlaps are ignored.

## Snapshot fingerprints

SHA-256 of the original bytes by filename suffix, for checking future releases.

```text
A  a22ca451d2b755ca2331886f7e00540c86f555f9f55704a59a19c691251f52e0
B  76de5115a55587f0e822e1096b684fd3ddde058fbefcbb19896df58820ace130
D  c0627ec39965dbe27829e4934cd20d71eb079f4e373287678737bba9423a306a
H  f0f925f0ba1ee68c4668d3e7a6732719b34623b22a0f5d017f9090e59f63c88e
L  f54f4486cc00344f8c86508c31c2ca3fad6d1d37ec3af5bcf609b4bbda5507ef
P  83f8c0edb20d09ef29b8500b48f9623e208379525688ade9e70a7df2d8749d55
R  1c39c3d4a6e41659b7a988538d7f363867592abc6f41a815de8746f6e2150574
V  353973fb300453946aea95733e8fb52338e4b59426d2ce6ca318363d4f84f10a
```
