const fs = require('fs');
const path = require('path');

const cards = JSON.parse(fs.readFileSync(path.resolve('data/cards.json'), 'utf8'));
const cardSources = JSON.parse(fs.readFileSync(path.resolve('data/card-sources.json'), 'utf8'));

// Ha a card-sources.json objektum (ID -> [források]), akkor Object.keys, ha tömb, akkor map
const existingIds = new Set(
  Array.isArray(cardSources) ? cardSources.map(c => c.id) : Object.keys(cardSources)
);

const missingCards = cards.filter(c => !existingIds.has(c.id));

const lines = missingCards.map(c => {
  const traits = Array.isArray(c.traits) ? c.traits.join(', ') : (c.traits || '');
  return `${c.id}|${c.set}|${c.type || ''}|${c.name || ''}|${c.subtitle || ''}|${traits}`;
});

fs.mkdirSync(path.resolve('data/cloud-batches'), { recursive: true });
fs.writeFileSync(path.resolve('data/cloud-batches/missing-batch.txt'), lines.join('\n'), 'utf8');

console.log(`Összesen ${missingCards.length} hiányzó kártya mentve ide: data/cloud-batches/missing-batch.txt`);