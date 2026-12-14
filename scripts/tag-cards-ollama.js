import fs from 'node:fs';
import path from 'node:path';

const OLLAMA_URL = 'http://127.0.0.1:11434';

const args = process.argv.slice(2);
const forceAll = args.includes('--force');
const limitArg = args.find((a) => a.startsWith('--limit='));
const modelArg = args.find((a) => a.startsWith('--model='));

const limit = limitArg ? Number.parseInt(limitArg.split('=')[1], 10) : Infinity;
const MODEL_NAME = modelArg ? modelArg.split('=')[1] : 'qwen2.5-coder:3b';

const CARDS_PATH = path.resolve('data/cards.json');
const SOURCES_PATH = path.resolve('data/sources.json');
const SETS_PATH = path.resolve('data/sets.json');
const OUTPUT_PATH = path.resolve('data/card-sources.json');

const SET_EXTRA_HINTS = {
  SOR: 'Spark of Rebellion (Original Trilogy Ep IV-VI, Rogue One, Star Wars Rebels)',
  SHD: 'Shadows of the Galaxy (The Mandalorian, Book of Boba Fett, Solo, Crimson Climb, Star Wars Outlaws)',
  TWI: 'Twilight of the Republic (The Clone Wars, Prequel Trilogy Ep I-III, Tales of the Jedi)',
  JTL: 'Jump to Lightspeed (iconic starfighters, pilots, and space battles across all eras and Squadrons)',
  LOF: 'Legends of the Force (Force users, Jedi, Sith across High Republic, The Acolyte, KOTOR, and the Skywalker Saga)',
  SEC: 'Secrets of Power (espionage, politics, and plots across Andor, Prequels, Clone Wars, Rebels, Original Trilogy)',
  LAW: 'A Lawless Time (bounty hunters, smugglers, crime syndicates across Solo, The Mandalorian, Book of Boba Fett, Outlaws, Clone Wars underworld)',
};

function loadJson(filePath, fallback = null) {
  if (!fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
}

function saveOutput(data) {
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(data, null, 2), 'utf-8');
}

async function checkOllama() {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const models = (data.models || []).map((m) => m.name);
    const hasModel = models.some((m) => m === MODEL_NAME || m.startsWith(`${MODEL_NAME}:`));
    if (!hasModel) {
      console.error(`HIBA: A(z) "${MODEL_NAME}" modell nincs meg az Ollamában.`);
      console.error(`Elérhető helyi modellek: ${models.join(', ') || 'nincs'}`);
      process.exit(1);
    }
  } catch {
    console.error('HIBA: Nem érem el a helyi Ollama szervert (http://127.0.0.1:11434).');
    console.error('Indítsd el az Ollama programot, majd futtasd újra a parancsot!');
    process.exit(1);
  }
}

function buildSourceCatalog(sources) {
  return sources
    .map((s) => `- "${s.id}": ${s.title} (${s.category}, era: ${s.era}, ${s.release_year})`)
    .join('\n');
}

async function classifyCard(card, sourceCatalog, validIds, setsDict) {
  const traits = Array.isArray(card.traits) && card.traits.length > 0 ? card.traits.join(', ') : 'none';
  const aspects = Array.isArray(card.aspects) && card.aspects.length > 0 ? card.aspects.join(', ') : 'none';

  const setCode = (card.set || '').toUpperCase();
  const setHint =
    SET_EXTRA_HINTS[setCode] ||
    (setsDict[setCode] ? `${setCode} - ${setsDict[setCode]}` : setCode || 'unknown');

  const systemPrompt = `You are a Star Wars canon lore expert. Your task is to identify which specific Star Wars movies, TV series, books/comics, or video games a Star Wars: Unlimited card comes from.

RULES:
1. Pick 1 to 3 most accurate source IDs from the ALLOWED SOURCE IDS list below.
2. Never invent new IDs. Return ONLY IDs that exist in the list.
3. Be precise:
   - Characters like Din Djarin, Grogu, Greef Karga, Moff Gideon -> "the-mandalorian" (NOT Bad Batch, even if they have the Bounty Hunter trait!).
   - Darth Vader in Original Trilogy sets -> "episode-4-a-new-hope", "episode-5-empire-strikes-back", "episode-6-return-of-the-jedi" (and "rogue-one" / "obi-wan-kenobi" only if specific to those).
   - Generic ships, weapons, locations, or events -> match them to the exact film/show/game where that specific ship, battle, or quote appears, using the SWU Set name/theme as a strong clue.
4. Return strictly valid JSON: {"source_ids": ["id-1", "id-2"]}`;

  const userPrompt = `Card to classify:
- Name: ${card.name}
- Subtitle: ${card.subtitle || 'none'}
- Card Type: ${card.type || 'unknown'}
- SWU Set: ${setHint}
- Traits: ${traits}
- Aspects: ${aspects}

ALLOWED SOURCE IDS:
${sourceCatalog}

Return strictly JSON: {"source_ids": [...]}`;

  const res = await fetch(`${OLLAMA_URL}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL_NAME,
      stream: false,
      format: 'json',
      options: {
        temperature: 0.1,
        num_predict: 120,
      },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  });

  if (!res.ok) throw new Error(`Ollama API hiba: HTTP ${res.status}`);

  const data = await res.json();
  const content = data.message?.content || '{}';

  try {
    const parsed = JSON.parse(content);
    const rawList = Array.isArray(parsed.source_ids)
      ? parsed.source_ids
      : Array.isArray(parsed)
        ? parsed
        : [];

    return Array.from(new Set(rawList.filter((id) => typeof id === 'string' && validIds.has(id))));
  } catch {
    return [];
  }
}

async function main() {
  const rawCards = loadJson(CARDS_PATH);
  const sources = loadJson(SOURCES_PATH);
  const setsDict = loadJson(SETS_PATH, {});

  if (!rawCards || !sources) {
    console.error('HIBA: Hiányzik a data/cards.json vagy a data/sources.json!');
    process.exit(1);
  }

  await checkOllama();

  const cards = Array.isArray(rawCards) ? rawCards : rawCards.cards || [];
  const validIds = new Set(sources.map((s) => s.id));
  const sourceCatalog = buildSourceCatalog(sources);

  const results = forceAll ? {} : loadJson(OUTPUT_PATH, {});
  const pending = cards.filter((c) => c.id && (forceAll || !Object.prototype.hasOwnProperty.call(results, c.id)));
  const batch = pending.slice(0, limit);

  console.log(`Modell: ${MODEL_NAME}`);
  console.log(`Alapkártyák: ${cards.length} | Már besorolva: ${Object.keys(results).length} | Most következik: ${batch.length}\n`);

  if (batch.length === 0) {
    console.log('Minden kártya kész! (Újrageneráláshoz használd a --force kapcsolót.)');
    return;
  }

  let processed = 0;
  const startedAt = Date.now();

  for (const card of batch) {
    const t0 = Date.now();
    try {
      const matchedIds = await classifyCard(card, sourceCatalog, validIds, setsDict);
      results[card.id] = matchedIds;
      processed++;

      const sec = ((Date.now() - t0) / 1000).toFixed(1);
      const label = matchedIds.length > 0 ? matchedIds.join(', ') : '(nincs találat)';
      console.log(`[${processed}/${batch.length}] ${card.id} (${card.name}) -> ${label} [${sec}s]`);

      if (processed % 5 === 0) saveOutput(results);
    } catch (err) {
      console.error(`Hiba (${card.id}): ${err.message}`);
    }
  }

  saveOutput(results);
  const totalMin = ((Date.now() - startedAt) / 60000).toFixed(1);
  console.log(`\nKész! Elmentve: data/card-sources.json (${Object.keys(results).length} kártya, ${totalMin} perc).`);
}

main();