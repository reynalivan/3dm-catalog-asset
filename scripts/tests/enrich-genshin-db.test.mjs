import assert from 'node:assert/strict';
import test from 'node:test';

import { enrichCatalogEntries } from '../enrich-genshin-db.mjs';

test('enriches matching Character and Weapon entries with localized tags while preserving hashes and thumbnails', () => {
  const indexes = {
    Character: {
      en: { namemap: { furina: 'Furina' } },
      zh: { namemap: { furina: '芙宁娜' } },
      ja: { namemap: { furina: 'フリーナ' } },
      ko: { namemap: { furina: '푸리나' } },
      id: { namemap: { furina: 'Furina' } },
      ru: { namemap: { furina: 'Фурина' } },
    },
    Weapon: {
      en: { namemap: { mistsplitterreforged: 'Mistsplitter Reforged' } },
      zh: { namemap: { mistsplitterreforged: '雾切之回光' } },
      ja: { namemap: { mistsplitterreforged: '霧切の廻光' } },
      ko: { namemap: { mistsplitterreforged: '안개를 가르는 회광' } },
      id: { namemap: { mistsplitterreforged: 'Mistsplitter Reforged' } },
      ru: { namemap: { mistsplitterreforged: 'Рассекающий туман' } },
    },
  };

  const original = [
    {
      name: 'Furina',
      object_type: 'Character',
      hash_db: { Default: ['abcdef12'] },
      runtime_targets: [{ hash: '12345678', resource_kind: 'position_vb' }],
      tags: ['Focalors', '芙宁娜'],
      thumbnail_path: 'assets/gimi/characters/furina.webp',
      metadata: { element: 'Hydro' },
    },
    {
      name: 'Unmatched Custom Entry',
      object_type: 'Character',
      hash_db: {},
      tags: ['Custom'],
      metadata: {},
    },
  ];

  const { entries, stats } = enrichCatalogEntries(
    original,
    indexes,
    '8e5badd60b5d894284ccc927a56c9683529d2592',
    '2026-12-19',
  );

  assert.equal(stats.matched_entries, 1);
  assert.equal(stats.tags_added, 3);
  assert.deepEqual(entries[0].hash_db, { Default: ['abcdef12'] });
  assert.deepEqual(entries[0].runtime_targets, [{ hash: '12345678', resource_kind: 'position_vb' }]);
  assert.equal(entries[0].thumbnail_path, 'assets/gimi/characters/furina.webp');
  assert.deepEqual(entries[0].tags, ['Focalors', '芙宁娜', 'フリーナ', '푸리나', 'Фурина']);
  assert.equal(entries[0].metadata.element, 'Hydro');
  assert.equal(entries[0].metadata.localized_names.zh, '芙宁娜');
  assert.equal(entries[0].metadata.localized_names.ru, 'Фурина');
  assert.equal(entries[0].metadata.genshin_db_commit, '8e5badd');
  assert.deepEqual(entries[1], original[1]);
});

test('is idempotent when re-run with identical genshin-db data', () => {
  const indexes = {
    Character: {
      en: { namemap: { amber: 'Amber' } },
      zh: { namemap: { amber: '安柏' } },
    },
    Weapon: {},
  };
  const first = enrichCatalogEntries(
    [{ name: 'Amber', object_type: 'Character', tags: [], metadata: {} }],
    indexes,
    '8e5badd60b5d894284ccc927a56c9683529d2592',
    '2026-12-19',
  );
  const second = enrichCatalogEntries(
    first.entries,
    indexes,
    '8e5badd60b5d894284ccc927a56c9683529d2592',
    '2026-12-20',
  );
  assert.equal(second.stats.tags_added, 0);
  assert.equal(second.stats.localized_fields_added, 0);
  assert.equal(second.entries[0], first.entries[0]);
});
