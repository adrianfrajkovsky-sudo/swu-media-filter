import fs from 'node:fs';
import path from 'node:path';

const SOURCES_PATH = path.resolve('data/sources.json');
const BATCH_DIR = path.resolve('data/cloud-batches');
const OUTPUT_PATH = path.resolve('data/card-sources.json');

const sources = JSON.parse(fs.readFileSync(SOURCES_PATH, 'utf-8'));
const validIds = new Set(sources.map((s) => s.id));

const merged = fs.existsSync(OUTPUT_PATH)
  ? JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf-8'))
  : {};

const jsonFiles = fs
  .readdirSync(BATCH_DIR)
  .filter((f) => f.startsWith('result-') && f.endsWith('.json'))
  .sort();

let addedCount = 0;

for (const file of jsonFiles) {
  const data = JSON.parse(fs.readFileSync(path.join(BATCH_DIR, file), 'utf-8'));
  for (const [cardId, rawSourceIds] of Object.entries(data)) {
    if (!Array.isArray(rawSourceIds)) continue;
    const cleaned = Array.from(new Set(rawSourceIds.filter((id) => validIds.has(id))));
    merged[cardId] = cleaned;
    addedCount++;
  }
  console.log(`Beolvasva: ${file}`);
}

fs.writeFileSync(OUTPUT_PATH, JSON.stringify(merged, null, 2), 'utf-8');
console.log(`\nKész! ${addedCount} bejegyzés feldolgozva. Összesen ${Object.keys(merged).length} kártya van a data/card-sources.json fájlban.`);