import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = join(root, 'manifest.json');
const snapshotRoot = join(root, 'metadata-snapshots');

function checksum(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function writeJson(path, value) {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

const CATEGORY_TO_OBJECT_TYPE = {
  character: 'Character',
  weapon: 'Weapon',
  skill: 'Skill',
  enemy: 'Enemy',
  npc: 'NPC',
  misc: 'Misc',
};

function objectTypeForCategory(category) {
  return CATEGORY_TO_OBJECT_TYPE[String(category ?? '').toLowerCase()] ?? 'Other';
}

function applyPromotedTargets(document, snapshotEntries) {
  const byName = new Map();
  for (const item of snapshotEntries ?? []) {
    byName.set(item.canonical_id, {
      runtimeTargets: item.runtime_targets ?? [],
      assetCategory: item.asset_category ?? null,
    });
  }

  let promotedEntries = 0;
  const matchedNames = new Set();
  for (const entry of document.entries ?? []) {
    const match = byName.get(entry.name);
    const runtimeTargets = match?.runtimeTargets ?? [];
    if (match) {
      matchedNames.add(entry.name);
      if (match.assetCategory && (!entry.object_type || entry.object_type.toLowerCase() === 'other')) {
        entry.object_type = objectTypeForCategory(match.assetCategory);
      }
    }
    if (runtimeTargets.length > 0) promotedEntries += 1;
    entry.runtime_targets = runtimeTargets;
    delete entry.thumbnail_path;
    for (const skin of entry.custom_skins ?? []) delete skin.thumbnail_skin_path;
  }

  const unmappedSnapshotEntries = [];
  for (const item of snapshotEntries ?? []) {
    if (!matchedNames.has(item.canonical_id) && (item.runtime_targets?.length ?? 0) > 0) {
      unmappedSnapshotEntries.push({
        canonical_id: item.canonical_id,
        asset_category: item.asset_category ?? null,
        target_count: item.runtime_targets.length,
      });
    }
  }

  return { promotedEntries, unmappedSnapshotEntries };
}

async function main() {
  const manifest = await readJson(manifestPath);
  const current = await readJson(join(snapshotRoot, 'current.json'));
  const snapshot = await readJson(
    join(snapshotRoot, 'generations', current.generation_id, 'runtime-targets-v2.json'),
  );
  const entriesByGame = new Map();
  for (const item of snapshot.entries ?? []) {
    const list = entriesByGame.get(item.game) ?? [];
    list.push(item);
    entriesByGame.set(item.game, list);
  }

  let promotedEntries = 0;
  const unmappedSnapshotEntries = [];
  for (const [game, catalog] of Object.entries(manifest.catalogs ?? {})) {
    const path = join(root, catalog.path);
    const document = await readJson(path);
    const result = applyPromotedTargets(document, entriesByGame.get(game) ?? []);
    promotedEntries += result.promotedEntries;
    for (const missing of result.unmappedSnapshotEntries) {
      unmappedSnapshotEntries.push({ game, ...missing });
    }
    const json = `${JSON.stringify(document, null, 2)}\n`;
    await writeFile(path, json, 'utf8');
    catalog.sha256 = checksum(json);
  }

  await writeJson(manifestPath, manifest);
  process.stdout.write(
    `Promoted runtime targets for ${promotedEntries} catalog entries (${unmappedSnapshotEntries.length} unpromoted snapshot entries).\n`,
  );
}

if (isMain) await main();

export { applyPromotedTargets, objectTypeForCategory };
