import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const gimiPath = join(root, 'catalog', 'gimi.json');
const manifestPath = join(root, 'manifest.json');
const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
const command = isMain ? process.argv[2] : null;

const REPO = 'theBowja/genshin-db';
const USER_AGENT = '3dm-catalog-asset-maintainer';
const LANGUAGES = [
  ['en', 'English'],
  ['zh', 'ChineseSimplified'],
  ['ja', 'Japanese'],
  ['ko', 'Korean'],
  ['id', 'Indonesian'],
  ['ru', 'Russian'],
];
const CATEGORIES = [
  ['Character', 'characters'],
  ['Weapon', 'weapons'],
];

if (isMain && !['check', 'update'].includes(command)) {
  throw new Error('Usage: node scripts/enrich-genshin-db.mjs <check|update>');
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function normalizeKey(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]/gu, '');
}

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': USER_AGENT,
    },
  });
  if (!response.ok) {
    throw new Error(`genshin-db request failed (${response.status}): ${url}`);
  }
  return response.json();
}

async function fetchLatestCommit() {
  const data = await fetchJson(`https://api.github.com/repos/${REPO}/commits/main`);
  if (typeof data?.sha !== 'string' || !/^[0-9a-f]{40}$/i.test(data.sha)) {
    throw new Error(`Unexpected commit SHA payload from ${REPO}`);
  }
  return data.sha.toLowerCase();
}

async function fetchIndexes(commit) {
  const result = {};
  for (const [objectType, folder] of CATEGORIES) {
    result[objectType] = {};
    for (const [code, langFolder] of LANGUAGES) {
      const url = `https://raw.githubusercontent.com/${REPO}/${commit}/src/data/index/${langFolder}/${folder}.json`;
      result[objectType][code] = await fetchJson(url);
    }
  }
  return result;
}

function buildLookupByObjectType(indexes) {
  const lookup = {};
  for (const [objectType] of CATEGORIES) {
    const englishIndex = indexes[objectType]?.en ?? {};
    const englishNamemap = englishIndex.namemap ?? {};
    const byKey = new Map();

    for (const [slug, englishName] of Object.entries(englishNamemap)) {
      const localized = {};
      for (const [code] of LANGUAGES) {
        const value = indexes[objectType]?.[code]?.namemap?.[slug];
        if (typeof value === 'string' && value.trim()) {
          localized[code] = value.trim();
        }
      }
      const key = normalizeKey(englishName);
      if (key) {
        byKey.set(key, { slug, englishName, localized });
      }
    }
    lookup[objectType] = byKey;
  }
  return lookup;
}

function mergeTags(existingTags, entryName, localizedNames) {
  const baseTags = Array.isArray(existingTags) ? [...existingTags] : [];
  const seen = new Set(baseTags.map((tag) => normalizeKey(tag)));
  const entryKey = normalizeKey(entryName);
  let added = 0;

  for (const value of Object.values(localizedNames)) {
    const trimmed = String(value ?? '').trim();
    const key = normalizeKey(trimmed);
    if (!trimmed || !key || key === entryKey || seen.has(key)) continue;
    baseTags.push(trimmed);
    seen.add(key);
    added += 1;
  }
  return { tags: baseTags, added };
}

function enrichCatalogEntries(entries, indexes, commit, enrichedAt) {
  const lookup = buildLookupByObjectType(indexes);
  let matchedEntries = 0;
  let tagsAdded = 0;
  let localizedFieldsAdded = 0;

  const updatedEntries = entries.map((entry) => {
    const typeLookup = lookup[entry.object_type];
    if (!typeLookup) return entry;

    const record = typeLookup.get(normalizeKey(entry.name));
    if (!record) return entry;

    matchedEntries += 1;
    const { tags, added } = mergeTags(entry.tags, entry.name, record.localized);
    tagsAdded += added;

    const existingLocalized =
      entry.metadata?.localized_names && typeof entry.metadata.localized_names === 'object'
        ? { ...entry.metadata.localized_names }
        : {};
    let entryLocalizedChanged = false;
    for (const [code, value] of Object.entries(record.localized)) {
      if (existingLocalized[code] !== value) {
        existingLocalized[code] = value;
        localizedFieldsAdded += 1;
        entryLocalizedChanged = true;
      }
    }

    if (added === 0 && !entryLocalizedChanged) {
      return entry;
    }

    return {
      ...entry,
      tags,
      metadata: {
        ...(entry.metadata ?? {}),
        localized_names: existingLocalized,
        genshin_db_commit: commit.slice(0, 7),
        genshin_db_enriched_at: enrichedAt,
      },
    };
  });

  return {
    entries: updatedEntries,
    stats: {
      total_entries: entries.length,
      matched_entries: matchedEntries,
      tags_added: tagsAdded,
      localized_fields_added: localizedFieldsAdded,
    },
  };
}

async function atomicWrite(targetPath, content) {
  await mkdir(dirname(targetPath), { recursive: true });
  const tempPath = `${targetPath}.tmp-${process.pid}`;
  await writeFile(tempPath, content, 'utf8');
  await rename(tempPath, targetPath);
}

async function main() {
  const commit = await fetchLatestCommit();
  const [rawCatalog, rawManifest, indexes, outfitsIndex] = await Promise.all([
    readFile(gimiPath, 'utf8'),
    readFile(manifestPath, 'utf8'),
    fetchIndexes(commit),
    fetchJson(`https://raw.githubusercontent.com/${REPO}/${commit}/src/data/index/English/outfits.json`),
  ]);

  const catalog = JSON.parse(rawCatalog);
  const manifest = JSON.parse(rawManifest);
  const enrichedAt = new Date().toISOString().slice(0, 10);
  const { entries, stats } = enrichCatalogEntries(catalog.entries, indexes, commit, enrichedAt);
  const outfitsCount = Object.keys(outfitsIndex?.namemap ?? {}).length;

  const report = {
    command,
    source: REPO,
    commit: commit.slice(0, 7),
    outfits_indexed: outfitsCount,
    ...stats,
  };

  if (command === 'update') {
    const nextCatalogText = `${JSON.stringify({ ...catalog, entries }, null, 2)}\n`;
    const nextHash = sha256(Buffer.from(nextCatalogText, 'utf8'));
    await atomicWrite(gimiPath, nextCatalogText);

    manifest.catalogs.gimi.sha256 = nextHash;
    await atomicWrite(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    report.gimi_sha256 = nextHash;
  }

  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

if (isMain) await main();

export {
  buildLookupByObjectType,
  enrichCatalogEntries,
  mergeTags,
  normalizeKey,
};
