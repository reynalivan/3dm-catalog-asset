import assert from 'node:assert/strict';
import test from 'node:test';

import { applyPromotedTargets, objectTypeForCategory } from '../promote-runtime-targets.mjs';

test('maps snapshot asset categories to catalog object types', () => {
  assert.equal(objectTypeForCategory('character'), 'Character');
  assert.equal(objectTypeForCategory('weapon'), 'Weapon');
  assert.equal(objectTypeForCategory('skill'), 'Skill');
  assert.equal(objectTypeForCategory('enemy'), 'Enemy');
  assert.equal(objectTypeForCategory('npc'), 'NPC');
  assert.equal(objectTypeForCategory('misc'), 'Misc');
  assert.equal(objectTypeForCategory('unknown'), 'Other');
});

test('promotes targets, upgrades missing or Other object_type, and reports unmatched snapshot entries', () => {
  const document = {
    entries: [
      { name: 'Furina', object_type: 'Character', thumbnail_path: 'old.png' },
      { name: 'Mistsplitter', object_type: 'Other' },
    ],
  };
  const snapshotEntries = [
    {
      canonical_id: 'Furina',
      asset_category: 'character',
      runtime_targets: [{ resource_kind: 'position_vb', hash: '11112222', slot: 'vb0' }],
    },
    {
      canonical_id: 'Mistsplitter',
      asset_category: 'weapon',
      runtime_targets: [{ resource_kind: 'index_buffer', hash: 'aaaa1111', slot: 'ib', match_first_index: 0 }],
    },
    {
      canonical_id: 'Hilichurl',
      asset_category: 'enemy',
      runtime_targets: [{ resource_kind: 'index_buffer', hash: 'bbbb2222', slot: 'ib', match_first_index: 0 }],
    },
  ];

  const result = applyPromotedTargets(document, snapshotEntries);
  assert.equal(result.promotedEntries, 2);
  assert.equal(document.entries[0].object_type, 'Character');
  assert.equal('thumbnail_path' in document.entries[0], false);
  assert.equal(document.entries[1].object_type, 'Weapon');
  assert.equal(document.entries[1].runtime_targets.length, 1);
  assert.deepEqual(result.unmappedSnapshotEntries, [
    { canonical_id: 'Hilichurl', asset_category: 'enemy', target_count: 1 },
  ]);
});