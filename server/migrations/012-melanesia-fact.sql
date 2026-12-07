-- Replace the published Melanesia fact while it still has its original wording. That
-- wording placed western New Guinea outside Melanesia, but the Melanesia outline
-- covers the whole island. A fact the owner has changed since stays as it is.
UPDATE meta SET value = json_set(value,
  '$.published.text', 'Melanesia takes in the whole island of New Guinea, although two countries share it. Papua New Guinea holds the eastern half, and the western half belongs to Indonesia.',
  '$.published.source', 'https://en.wikipedia.org/wiki/Melanesia')
WHERE key = 'fact-review/melanesia'
  AND json_extract(value, '$.published.text') = 'The island of New Guinea runs across a boundary on regional maps. Its eastern part is Papua New Guinea in Melanesia, while the western part belongs to Indonesia in Southeast Asia.';
