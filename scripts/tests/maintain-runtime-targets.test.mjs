import assert from 'node:assert/strict';
import test from 'node:test';

import {
  cachedMetadataKey,
  callbackSlot,
  candidateV2Snapshot,
  collectTargets,
  findAmbiguousHashes,
  inferAssetCategory,
  isMetadataPath,
  resolveMetadataBytes,
} from '../maintain-runtime-targets.mjs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('extracts GIMI geometry keys without requiring hash in the key name', () => {
  const targets = collectTargets({
    root_vs: '653c63ba4a73ca8b',
    draw_vb: '44e3487a',
    position_vb: '6895f405',
    blend_vb: 'e211de60',
    texcoord_vb: '8b17a419',
    ib: 'e811d2a1',
    texture_hashes: { FaceDiffuse: 'a44625da' },
  });

  assert.deepEqual(
    targets.map((target) => [target.resource_kind, target.hash]),
    [
      ['shader', '653c63ba4a73ca8b'],
      ['draw_vb', '44e3487a'],
      ['position_vb', '6895f405'],
      ['vertex_buffer', 'e211de60'],
      ['vertex_buffer', '8b17a419'],
      ['index_buffer', 'e811d2a1'],
      ['texture', 'a44625da'],
    ],
  );
  assert.equal(callbackSlot(targets[2]), 'vb0');
  assert.equal(callbackSlot(targets[3]), 'vb1');
  assert.equal(callbackSlot(targets[4]), 'vb2');
  assert.equal(callbackSlot(targets[6]), null);
});

test('creates index-buffer candidates with every validated draw context', () => {
  const candidate = {
    game: 'gimi',
    path: 'PlayerCharacterData/Arlecchino/hash.json',
    status: 'mapped_candidate',
    mapping: {
      canonical_id: 'Arlecchino',
      variant: 'Default',
    },
    object_indexes: [40179, 0, 40179],
    targets: [
      { resource_kind: 'position_vb', hash: '6895f405', source_key: 'position_vb' },
      { resource_kind: 'index_buffer', hash: 'e811d2a1', source_key: 'ib' },
    ],
  };
  const entries = candidateV2Snapshot([candidate], {
    gimi: {
      repository: 'SilentNightSound/GI-Model-Importer-Assets',
      commit: '2039d16',
    },
  });

  assert.equal(entries.length, 1);
  assert.deepEqual(
    entries[0].runtime_targets
      .filter((target) => target.resource_kind === 'index_buffer')
      .map((target) => target.match_first_index),
    [0, 40179],
  );
});

test('reports only typed collisions between different canonical identities', () => {
  const collisions = findAmbiguousHashes([
    {
      game: 'gimi',
      canonical_id: 'Character A',
      runtime_targets: [{ resource_kind: 'position_vb', hash: 'shared00', slot: 'vb0' }],
    },
    {
      game: 'gimi',
      canonical_id: 'Character B',
      runtime_targets: [{ resource_kind: 'position_vb', hash: 'shared00', slot: 'vb0' }],
    },
  ]);

  assert.deepEqual(collisions, [{
    key: 'gimi:shared00:position_vb:vb0:',
    canonical_ids: ['Character A', 'Character B'],
  }]);
});

test('matches non-character hash.json paths and classifies asset categories', () => {
  const cases = [
    ['PlayerCharacterData/Furina/hash.json', 'character'],
    ['WeaponData/Swords/Mistsplitter/hash.json', 'weapon'],
    ['SkillData/Oz/hash.json', 'skill'],
    ['SkillObjData/LightningLord/hash.json', 'skill'],
    ['EnemyData/Hilichurl/hash.json', 'enemy'],
    ['NPCData/Katheryne/hash.json', 'npc'],
    ['MiscellaneousData/Seelie/hash.json', 'misc'],
    ['UnknownBucket/Item/hash.json', 'other'],
  ];

  for (const [path, expectedCategory] of cases) {
    assert.equal(isMetadataPath(path, ['**/hash.json']), true, path);
    assert.equal(inferAssetCategory(path), expectedCategory, path);
  }
  assert.equal(isMetadataPath('WeaponData/Swords/Mistsplitter/hash.json', ['PlayerCharacterData/**/hash.json']), false);

  const entries = candidateV2Snapshot([{
    game: 'gimi',
    path: 'WeaponData/Swords/Mistsplitter/hash.json',
    asset_category: 'weapon',
    status: 'mapped_candidate',
    mapping: { canonical_id: 'Mistsplitter', variant: 'Default' },
    object_indexes: [0],
    targets: [{ resource_kind: 'index_buffer', hash: 'aaaa1111', source_key: 'ib' }],
  }], {
    gimi: {
      repository: 'SilentNightSound/GI-Model-Importer-Assets',
      commit: '2039d16',
    },
  });
  assert.equal(entries[0].asset_category, 'weapon');
});

test('reuses cached upstream metadata when repository, path, and blob SHA match', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'catalog-cache-test-'));
  try {
    const cachedFile = join(dir, 'hash.json');
    const cachedPayload = Buffer.from('{"position_vb":"12345678"}', 'utf8');
    await writeFile(cachedFile, cachedPayload);

    const source = {
      repository: 'SilentNightSound/GI-Model-Importer-Assets',
      commit: '2039d16',
    };
    const entry = {
      path: 'PlayerCharacterData/Furina/hash.json',
      sha: 'abc123def456',
    };
    const cacheIndex = new Map([
      [cachedMetadataKey(source.repository, entry.path, entry.sha), cachedFile],
    ]);

    let fetchCalls = 0;
    const hit = await resolveMetadataBytes(source, entry, cacheIndex, async () => {
      fetchCalls += 1;
      return new Uint8Array();
    });
    assert.equal(hit.cacheHit, true);
    assert.equal(fetchCalls, 0);
    assert.equal(Buffer.from(hit.bytes).toString('utf8'), '{"position_vb":"12345678"}');

    const miss = await resolveMetadataBytes(
      source,
      { ...entry, sha: 'different-sha' },
      cacheIndex,
      async () => {
        fetchCalls += 1;
        return new Uint8Array(Buffer.from('{"fresh":true}', 'utf8'));
      },
    );
    assert.equal(miss.cacheHit, false);
    assert.equal(fetchCalls, 1);
    assert.equal(Buffer.from(miss.bytes).toString('utf8'), '{"fresh":true}');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
