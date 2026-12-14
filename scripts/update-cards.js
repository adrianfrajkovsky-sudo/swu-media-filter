import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, '../data');
const CARDS_PATH = path.join(DATA_DIR, 'cards.json');
const CARD_SOURCES_PATH = path.join(DATA_DIR, 'card-sources.json');

const API_BASE = 'https://api.swu-db.com';

// Alapértelmezett SWU szettek (fő kiegészítők + különleges szettek)
const DEFAULT_SETS = [
  'SOR',  // Spark of Rebellion
  'SHD',  // Shadows of the Galaxy
  'TWI',  // Twilight of the Republic
  'JTL',  // Jump to Lightspeed
  'LOF',  // Legends of the Force
  'SEC',  // Secrets of Power
  'IBH',  // Intro Battle: Hoth
  'LAW',  // A Lawless Time
  'TS26', // Twin Suns 2026
  'ASH',  // Ashes of the Empire
  'HMW',  // Homeworlds
  'IC27', // Icons 2027
];

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw);
  } catch (err) {
    console.error(`Hiba a fájl olvasásakor (${filePath}):`, err.message);
    return fallback;
  }
}

function normalizeCard(raw) {
  const setCode = String(raw.Set || '').toUpperCase().trim();
  const numPadded = String(raw.Number || '').padStart(3, '0');
  const id = `${setCode}-${numPadded}`;

  return {
    id,
    set: setCode,
    number: numPadded,
    name: raw.Name || '',
    subtitle: raw.Subtitle || null,
    type: raw.Type || '',
    aspects: Array.isArray(raw.Aspects) ? raw.Aspects : [],
    traits: Array.isArray(raw.Traits) ? raw.Traits : [],
    cost: raw.Cost !== undefined && raw.Cost !== null ? String(raw.Cost) : null,
    image_url: raw.FrontArt || null,
  };
}

async function fetchCardsForSet(setCode) {
  const res = await fetch(`${API_BASE}/cards/${setCode.toLowerCase()}`);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const json = await res.json();
  const rawList = Array.isArray(json) ? json : json.data || [];

  // Csak az alap (Normal) kártyákat tartjuk meg, hogy ne legyenek variáns duplikációk
  return rawList.filter((c) => !c.VariantType || c.VariantType === 'Normal');
}

async function main() {
  const cliSets = process.argv
    .slice(2)
    .map((s) => s.toUpperCase().trim())
    .filter(Boolean);

  console.log('SWU kártya-adatbázis frissítése...');

  const existingRaw = readJsonSafe(CARDS_PATH, []);
  const isWrappedObject = !Array.isArray(existingRaw) && Array.isArray(existingRaw.cards);
  const existingCards = isWrappedObject
    ? existingRaw.cards
    : Array.isArray(existingRaw)
      ? existingRaw
      : [];

  const cardMap = new Map();
  const existingSetCodes = new Set();

  for (const card of existingCards) {
    if (card && card.id) {
      cardMap.set(card.id, card);
      if (card.set) existingSetCodes.add(String(card.set).toUpperCase().trim());
    }
  }

  const cardSources = readJsonSafe(CARD_SOURCES_PATH, {});

  // Ha nincs parancssori szett megadva, az alaplistát + a már meglévő szetteket ellenőrzi
  const targetSets =
    cliSets.length > 0
      ? cliSets
      : Array.from(new Set([...DEFAULT_SETS, ...existingSetCodes]));

  console.log(`Ellenőrzött szettek (${targetSets.length}): ${targetSets.join(', ')}\n`);

  let addedCount = 0;
  let updatedCount = 0;

  for (const setCode of targetSets) {
    try {
      process.stdout.write(`→ ${setCode} letöltése... `);
      const rawCards = await fetchCardsForSet(setCode);
      let setAdded = 0;

      for (const raw of rawCards) {
        const normalized = normalizeCard(raw);
        if (!normalized.id || !normalized.name) continue;

        if (!cardMap.has(normalized.id)) {
          cardMap.set(normalized.id, normalized);
          addedCount += 1;
          setAdded += 1;
        } else {
          // Meglévő kártya hiányzó adatainak kiegészítése (a meglévő adatok megtartásával)
          const prev = cardMap.get(normalized.id);
          cardMap.set(normalized.id, {
            ...normalized,
            ...prev,
            image_url: prev.image_url || normalized.image_url,
            cost: prev.cost ?? normalized.cost,
            aspects: prev.aspects?.length ? prev.aspects : normalized.aspects,
            traits: prev.traits?.length ? prev.traits : normalized.traits,
          });
          updatedCount += 1;
        }

        // Új kártyánál üres tömböt veszünk fel a card-sources.json-be (a meglévőket nem bántjuk!)
        if (!Object.prototype.hasOwnProperty.call(cardSources, normalized.id)) {
          cardSources[normalized.id] = [];
        }
      }

      console.log(`kész (${rawCards.length} lap, +${setAdded} új).`);
    } catch (err) {
      console.log(`kihagyva (${err.message})`);
    }
  }

  const mergedCards = Array.from(cardMap.values()).sort((a, b) =>
    a.id.localeCompare(b.id)
  );

  const outputCards = isWrappedObject
    ? { ...existingRaw, cards: mergedCards }
    : mergedCards;

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(CARDS_PATH, JSON.stringify(outputCards, null, 2) + '\n', 'utf-8');
  fs.writeFileSync(CARD_SOURCES_PATH, JSON.stringify(cardSources, null, 2) + '\n', 'utf-8');

  console.log('\nÖsszegzés:');
  console.log(`• Új kártyák hozzáadva: ${addedCount}`);
  console.log(`• Meglévő kártyák ellenőrizve: ${updatedCount}`);
  console.log(`• Összes kártya a cards.json-ben: ${mergedCards.length}`);
}

main().catch((err) => {
  console.error('Váratlan hiba:', err);
  process.exit(1);
});