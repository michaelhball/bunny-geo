-- Replace the published Indonesia fact while it still has its original wording. That wording
-- called Indonesia the largest country made up entirely of islands without saying that the
-- claim counts Australia as a continent. A fact the owner has changed since stays as it is.
UPDATE meta SET value = json_set(value, '$.published.text', 'Indonesia is the world''s largest country made up only of islands, because geographers count Australia as a continent rather than an island. Its 13,466 islands stretch across the equator from Sumatra to the western half of New Guinea.')
WHERE key = 'fact-review/indonesia'
  AND json_extract(value, '$.published.text') = 'The equator crosses several countries, but Indonesia has the largest land area of any country made up entirely of islands. Its territory stretches from Sumatra to the western half of New Guinea.';
