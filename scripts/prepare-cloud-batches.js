import fs from 'node:fs';
import path from 'node:path';

const CARDS_PATH = path.resolve('data/cards.json');
const OUT_DIR = path.resolve('data/cloud-batches');
const CHUNK_SIZE = 750;

const raw = JSON.parse(fs.readFileSync(CARDS_PATH, 'utf-8'));
const cards = Array.isArray(raw) ? raw : raw.cards || [];

fs.mkdirSync(OUT_DIR, { recursive: true });

// Régi batch fájlok törlése
for (const file of fs.readdirSync(OUT_DIR)) {
  if (file.startsWith('batch-') && file.endsWith('.txt')) {
    fs.unlinkSync(path.join(OUT_DIR, file));
  }
}

const lines = cards.map((c) => {
  const traits = Array.isArray(c.traits) ? c.traits.join(', ') : '';
  return `${c.id}|${c.set}|${c.type}|${c.name}|${c.subtitle || ''}|${traits}`;
});

let batchIndex = 1;
for (let i = 0; i < lines.length; i += CHUNK_SIZE) {
  const chunk = lines.slice(i, i + CHUNK_SIZE);
  const fileName = `batch-${batchIndex}.txt`;
  fs.writeFileSync(path.join(OUT_DIR, fileName), chunk.join('\n'), 'utf-8');
  console.log(`Létrehozva: data/cloud-batches/${fileName} (${chunk.length} kártya)`);
  batchIndex++;
}

console.log(`\nKész! Összesen ${cards.length} kártya szétosztva ${batchIndex - 1} csomagba.`);