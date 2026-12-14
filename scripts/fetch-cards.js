import fs from 'node:fs';
import path from 'node:path';

const SETS = [
  'sor', 'shd', 'twi', 'jtl', 'lof', 'sec', 'law',
  'ash', 'hmw', 'ic27',
];

const CARDS_OUTPUT = path.resolve('data/cards.json');
const SETS_OUTPUT = path.resolve('data/sets.json');
const CARD_SOURCES_PATH = path.resolve('data/card-sources.json');

const EXCLUDED_VARIANTS = [
  'hyperspace', 'showcase', 'prestige', 'foil',
  'promo', 'judge', 'op', 'weekly', 'event',
  'serialized', 'convention', 'special', 'alt',
  'borderless', 'extended',
];

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
};

function normalizeVariantTokens(val, isFoilFlag = false) {
  const tokens = [];
  if (isFoilFlag) tokens.push('foil');

  if (val) {
    const rawList = Array.isArray(val) ? val : [val];
    for (const item of rawList) {
      String(item)
        .toLowerCase()
        .split(/[\s,/_-]+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .forEach((t) => tokens.push(t));
    }
  }

  return tokens.length > 0 ? tokens : ['normal'];
}

function isExcludedVariant(tokens, hasVariantParent = false) {
  if (hasVariantParent) return true;
  return tokens.some((token) => EXCLUDED_VARIANTS.includes(token));
}

async function safeFetchJson(url) {
  try {
    const res = await fetch(url, {
      headers: BROWSER_HEADERS,
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      return { ok: false, status: res.status, data: null };
    }
    const data = await res.json();
    return { ok: true, status: res.status, data };
  } catch (err) {
    return { ok: false, status: err.name || 'ERR', data: null };
  }
}

// 1. Forrás: swu-db.com
async function fetchFromSwuDb(setCode) {
  const lower = setCode.toLowerCase();
  const urls = [
    `https://api.swu-db.com/cards/${lower}`,
    `https://api.swu-db.com/cards/search?q=e:${lower}`,
  ];

  let bestRaw = [];
  let lastStatus = 'NO_DATA';

  for (const url of urls) {
    const res = await safeFetchJson(url);
    lastStatus = res.status;
    if (!res.ok || !res.data) continue;
    const raw = Array.isArray(res.data) ? res.data : res.data.data || [];
    if (raw.length > bestRaw.length) {
      bestRaw = raw;
    }
  }

  if (bestRaw.length === 0) {
    return { sourceName: 'swu-db.com', status: lastStatus, items: [] };
  }

  return {
    sourceName: 'swu-db.com',
    status: 200,
    items: bestRaw.map((c) => {
      const isFoil = Boolean(c.Foil || c.foil || c.IsFoil || c.isFoil);
      return {
        set: String(c.Set || c.set || setCode).toUpperCase(),
        number: String(c.Number || c.number || '').trim(),
        name: String(c.Name || c.name || '').trim(),
        subtitle: c.Subtitle || c.subtitle ? String(c.Subtitle || c.subtitle).trim() : null,
        type: String(c.Type || c.type || '').trim(),
        variantTokens: normalizeVariantTokens(c.VariantType || c.variantType, isFoil),
        hasVariantParent: false,
        aspects: c.Aspects || c.aspects || [],
        traits: c.Traits || c.traits || [],
        cost: c.Cost ?? c.cost ?? null,
        image_url: c.FrontArt || c.frontArt || c.image_url || '',
      };
    }),
  };
}

// 2. Forrás: swuapi.com
let cachedSwuApiAll = null;

async function fetchFromSwuApi(setCode) {
  const upper = setCode.toUpperCase();

  const directUrls = [
    `https://api.swuapi.com/cards?set=${upper}&limit=500`,
    `https://api.swuapi.com/cards?expansion=${upper}&limit=500`,
  ];

  let lastStatus = 'NO_DATA';

  for (const url of directUrls) {
    const res = await safeFetchJson(url);
    lastStatus = res.status;
    if (!res.ok || !res.data) continue;
    const raw = Array.isArray(res.data) ? res.data : res.data.data || res.data.cards || [];
    const matching = raw.filter(
      (c) => String(c.set || c.Set || c.expansion || '').toUpperCase() === upper
    );
    if (matching.length > 0) {
      return {
        sourceName: 'swuapi.com',
        status: 200,
        items: mapSwuApiItems(matching, upper),
      };
    }
  }

  if (cachedSwuApiAll === null) {
    const dumpRes = await safeFetchJson('https://api.swuapi.com/export/all');
    if (dumpRes.ok && dumpRes.data) {
      cachedSwuApiAll = Array.isArray(dumpRes.data)
        ? dumpRes.data
        : dumpRes.data.cards || dumpRes.data.data || [];
    } else {
      cachedSwuApiAll = [];
      lastStatus = dumpRes.status;
    }
  }

  const fromDump = cachedSwuApiAll.filter(
    (c) => String(c.set || c.Set || c.expansion || '').toUpperCase() === upper
  );

  return {
    sourceName: 'swuapi.com',
    status: fromDump.length > 0 ? 200 : lastStatus,
    items: mapSwuApiItems(fromDump, upper),
  };
}

function mapSwuApiItems(raw, upper) {
  return raw.map((c) => {
    const isFoil = Boolean(c.foil || c.Foil || c.is_foil || c.isFoil);
    return {
      set: String(c.set || c.Set || upper).toUpperCase(),
      number: String(c.number || c.Number || c.card_number || '').trim(),
      name: String(c.name || c.Name || c.title || '').trim(),
      subtitle: c.subtitle || c.Subtitle ? String(c.subtitle || c.Subtitle).trim() : null,
      type: String(c.type || c.Type || '').trim(),
      variantTokens: normalizeVariantTokens(c.variant_type || c.variantType || c.VariantType, isFoil),
      hasVariantParent: Boolean(c.variant_of || c.variantOf),
      aspects: c.aspects || c.Aspects || [],
      traits: c.traits || c.Traits || [],
      cost: c.cost ?? c.Cost ?? null,
      image_url: c.front_art || c.frontArt || c.FrontArt || c.image_url || c.imageUrl || '',
    };
  });
}

// 3. Forrás: Hivatalos FFG API (starwarsunlimited.com)
async function fetchFromOfficialFfg(setCode) {
  const upper = setCode.toUpperCase();
  const collected = [];
  let page = 1;
  let pageCount = 1;
  let lastStatus = 200;

  while (page <= pageCount) {
    const url =
      `https://admin.starwarsunlimited.com/api/cards` +
      `?locale=en&filters[expansion][code][$eqi]=${encodeURIComponent(upper)}` +
      `&pagination[page]=${page}&pagination[pageSize]=100&populate=*`;

    const res = await safeFetchJson(url);
    lastStatus = res.status;

    if (!res.ok || !res.data) {
      return { sourceName: 'starwarsunlimited.com', status: lastStatus, items: [] };
    }

    const raw = Array.isArray(res.data.data) ? res.data.data : [];
    if (raw.length === 0 && page === 1) {
      return { sourceName: 'starwarsunlimited.com', status: 200, items: [] };
    }

    pageCount = res.data.meta?.pagination?.pageCount || 1;

    for (const entry of raw) {
      const a = entry.attributes || entry;
      const variantsRaw = a.variantTypes?.data || a.variantTypes || [];
      const variantNames = Array.isArray(variantsRaw)
        ? variantsRaw.map((v) => v.attributes?.name || v.name || '').filter(Boolean)
        : [];

      const isFoil = Boolean(a.foil || a.isFoil || a.hasFoil);
      const hasVariantParent = Boolean(a.variantOf?.data || a.variantOf);

      const rawArt =
        a.artFront?.data?.attributes?.url ||
        a.artFront?.url ||
        a.frontArt ||
        '';
      const imageUrl = rawArt.startsWith('/')
        ? `https://admin.starwarsunlimited.com${rawArt}`
        : rawArt;

      const aspectsRaw = a.aspects?.data || a.aspects || [];
      const traitsRaw = a.traits?.data || a.traits || [];

      collected.push({
        set: String(a.expansion?.data?.attributes?.code || upper).toUpperCase(),
        number: String(a.cardNumber ?? a.number ?? '').trim(),
        name: String(a.title || a.name || '').trim(),
        subtitle: a.subtitle ? String(a.subtitle).trim() : null,
        type: String(a.type?.data?.attributes?.name || a.type?.name || a.type || '').trim(),
        variantTokens: normalizeVariantTokens(variantNames, isFoil),
        hasVariantParent,
        aspects: Array.isArray(aspectsRaw)
          ? aspectsRaw.map((x) => x.attributes?.name || x.name || x).filter(Boolean)
          : [],
        traits: Array.isArray(traitsRaw)
          ? traitsRaw.map((x) => x.attributes?.name || x.name || x).filter(Boolean)
          : [],
        cost: a.cost ?? null,
        image_url: imageUrl,
      });
    }

    page++;
  }

  return { sourceName: 'starwarsunlimited.com', status: lastStatus, items: collected };
}

function extractBaseCards(rawItems) {
  const sorted = [...rawItems].sort((a, b) => {
    const numA = Number.parseInt(String(a.number || '99999').replace(/\D/g, ''), 10) || 99999;
    const numB = Number.parseInt(String(b.number || '99999').replace(/\D/g, ''), 10) || 99999;
    return numA - numB;
  });

  const seenInSet = new Set();
  const baseCards = [];

  for (const c of sorted) {
    if (isExcludedVariant(c.variantTokens, c.hasVariantParent)) continue;
    if (!c.name) continue;

    // Kártyaszám nélküli egyedi kulcs: a legkisebb sorszámú alapkártya marad meg,
    // a magasabb sorszámú variánsok (Hyperspace/Showcase/Prestige) kimaradnak
    const uniqueKey = `${c.set}|${c.name.toLowerCase()}|${(c.subtitle || '').toLowerCase()}|${c.type.toLowerCase()}`;
    if (seenInSet.has(uniqueKey)) continue;
    seenInSet.add(uniqueKey);

    const paddedNum = c.number ? c.number.padStart(3, '0') : String(baseCards.length + 1).padStart(3, '0');

    baseCards.push({
      id: `${c.set}-${paddedNum}`,
      set: c.set,
      number: paddedNum,
      name: c.name,
      subtitle: c.subtitle,
      type: c.type,
      aspects: c.aspects,
      traits: c.traits,
      cost: c.cost,
      image_url: c.image_url,
    });
  }

  return baseCards;
}

async function fetchBestSourceForSet(setCode) {
  const results = await Promise.all([
    fetchFromSwuDb(setCode),
    fetchFromSwuApi(setCode),
    fetchFromOfficialFfg(setCode),
  ]);

  let best = null;
  const diag = [];

  for (const r of results) {
    const baseCards = extractBaseCards(r.items);
    diag.push(`${r.sourceName}: ${baseCards.length} (${r.status})`);

    if (baseCards.length > 0 && (!best || baseCards.length > best.cards.length)) {
      best = {
        sourceName: r.sourceName,
        cards: baseCards,
      };
    }
  }

  return { best, diag: diag.join(' | ') };
}

async function fetchAllCards() {
  console.log(`Lekérdezendő szettek (${SETS.length} db): ${SETS.map((c) => c.toUpperCase()).join(', ')}\n`);

  const allBaseCards = [];
  const setsDictionary = {};

  for (const setCode of SETS) {
    const upperCode = setCode.toUpperCase();
    const { best, diag } = await fetchBestSourceForSet(setCode);

    if (!best) {
      console.log(`${upperCode}: 0 lap -> [${diag}]`);
      continue;
    }

    allBaseCards.push(...best.cards);
    setsDictionary[upperCode] = upperCode;
    console.log(`${upperCode}: ${best.cards.length} lap (${best.sourceName}) -> [${diag}]`);
  }

  fs.mkdirSync(path.dirname(CARDS_OUTPUT), { recursive: true });
  fs.writeFileSync(CARDS_OUTPUT, JSON.stringify(allBaseCards, null, 2), 'utf-8');
  fs.writeFileSync(SETS_OUTPUT, JSON.stringify(setsDictionary, null, 2), 'utf-8');

  console.log(`\nKész! Összesen ${allBaseCards.length} alapkártya elmentve ide: data/cards.json`);

  if (fs.existsSync(CARD_SOURCES_PATH)) {
    const mapped = JSON.parse(fs.readFileSync(CARD_SOURCES_PATH, 'utf-8'));
    const unmapped = allBaseCards.filter((c) => !(c.id in mapped));
    if (unmapped.length > 0) {
      console.log(`\nÚj, még forrás nélküli kártyák (${unmapped.length} db):`);
      for (const c of unmapped) {
        console.log(`${c.id}|${c.set}|${c.type}|${c.name}|${c.subtitle || ''}|${(c.traits || []).join(', ')}`);
      }
    }
  }
}

fetchAllCards();