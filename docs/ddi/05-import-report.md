# DDInter local import report

14 December 2026 · Smart Prescription & Disease Risk Predictor · Member 3

Both writes and verification succeeded. All [inspection](03-data-inspection.md) counts matched. The second run inserted and modified zero documents. The eight file hashes reproduced the [approved fingerprint](04-schema.md) before each run and again during verification. See [credit and license](02-license-notes.md). Derived data uses CC BY-NC-SA 4.0.

## Environment and commands

The workspace lacked a backend. The new backend uses Node v26.13.0, Mongoose 8.24.13 and csv-parse 6.2.1. The first npm install was blocked by sandbox network permissions. Retrying the same command with network access succeeded. A separate MongoDB process used a new data directory. Before import the read-only check returned `smart_risk_ddi_dev 24180 []`, confirming the database name, matching process ID and empty collection list.

PowerShell commands from the project root, in execution order. The startup step was for this fresh instance only. Skip startup if it is already running. The URI assignment is scoped to each shell and contains no credentials.

```powershell
npm.cmd --prefix backend install --ignore-scripts --no-audit --no-fund --fetch-retries=0
New-Item -ItemType Directory -Path data/.ddi-mongo -ErrorAction Stop
Start-Process -WindowStyle Hidden -FilePath 'C:\Program Files\MongoDB\Server\4.4\bin\mongod.exe' -ArgumentList '--dbpath D:\PROJECT\Smart-Risk\data\.ddi-mongo --logpath D:\PROJECT\Smart-Risk\data\.ddi-mongo\mongo.log --bind_ip 127.0.0.1 --port 27183' -PassThru
$env:MONGODB_URI='mongodb://127.0.0.1:27183/smart_risk_ddi_dev'
node -e "const m=require('./backend/node_modules/mongoose');m.connect(process.env.MONGODB_URI,{serverSelectionTimeoutMS:3000}).then(async()=>{const db=m.connection.db;console.log(db.databaseName, (await db.admin().command({serverStatus:1})).pid,await db.listCollections().toArray());await m.disconnect()}).catch(e=>console.log(e.name))"
npm.cmd --prefix backend run ddi:import -- --dry-run
$env:MONGODB_URI='mongodb://127.0.0.1:27183/smart_risk_ddi_dev'
npm.cmd --prefix backend run ddi:import
$env:MONGODB_URI='mongodb://127.0.0.1:27183/smart_risk_ddi_dev'
npm.cmd --prefix backend run ddi:import
$env:MONGODB_URI='mongodb://127.0.0.1:27183/smart_risk_ddi_dev'
npm.cmd --prefix backend run ddi:verify
node --input-type=module -e "import {snapshot} from './backend/scripts/ddi/snapshot.js';const names=[...snapshot().medicines.values()].map(m=>m.genericName);for(const re of [/sodium/i,/[^ -~]/,/[+\/]/,/calcitriol/i]){const matches=names.filter(n=>re.test(n));console.log(re,matches.length,matches.slice(0,4))}"
```

## Timings and writes

Script timers include CSV parsing and database work where applicable. They exclude npm startup and dependency installation.

| Run | Seconds | Medicines inserted / matched / modified | Interactions inserted / matched / modified |
|---|---:|---|---|
| Dry run | 3.308 | No connection | No connection |
| First import | 36.026 | 1939 / 0 / 0 | 160235 / 0 / 0 |
| Repeat import | 36.039 | 0 / 1939 / 0 | 0 / 160235 / 0 |
| Verification | 3.850 | Read only | Read only |

Each parse counted 222,383 rows, 62,148 duplicate copies and zero malformed records. The importer writes batches of up to 1,000 using insert-only upserts. Conflicting existing values fail against the unique keys. The audit file `data/import-skipped.log` grew to 140,977,221 bytes across the dry run and both imports because every row undergoes severity normalization or duplicate handling. It is append-only and excluded from Git along with the local database.

## Actual verification output

The verifier checked all names, pairs, severities and provenance against the CSV snapshot. The five random records below additionally compare original side-specific names and IDs to their canonical database representation. A 1 on a sample or index check means it matched. The sample changes each run.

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
ddinter_downloads_code_A.csv#32907 DDInter1593 | Rifaximin | DDInter1281 | Neratinib | Moderate 1 PASS
ddinter_downloads_code_A.csv#7875 DDInter1244 | Morphine | DDInter1329 | Oliceridine | Major 1 PASS
ddinter_downloads_code_B.csv#1665 DDInter286 | Caplacizumab | DDInter108 | Apixaban | Major 1 PASS
ddinter_downloads_code_A.csv#19815 DDInter1516 | Pregabalin | DDInter571 | Diphenoxylate | Moderate 1 PASS
ddinter_downloads_code_L.csv#35870 DDInter1251 | Mycophenolate mofetil | DDInter1763 | Temsirolimus | Moderate 1 PASS
Elapsed seconds: 3.850
```

## Observations

Task 3 explicitly requested lowercase severity and whitespace normalization. The schema document now records these changes. Unknown remains distinct from a missing pair. No descriptions or aliases were added.

Among unique display names, 20 contain “sodium” including Porfimer sodium and Salicylic acid (sodium). Three contain a slash or plus sign, including vaccine strain names and Human botulinum neurotoxin A/B immune globulin. Splitting on punctuation could corrupt names. Calcitriol and Calcitriol (topical) remain separate. No display name contained characters outside printable ASCII.

The scripts require an environment variable targeting the loopback address 127.0.0.1 and database name smart_risk_ddi_dev. The data fingerprint pins this approved release. A future release requires reviewing the fingerprint and counts separately. No outstanding count differences or data decisions remain for this import.
