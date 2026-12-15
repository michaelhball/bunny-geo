-- Website place facts in metric units. Each statement replaces a published fact, and the
-- reviewer's choice of it, only while the fact still has its wording in feet, miles, or miles
-- per hour. A fact the owner has changed since stays as it is.
UPDATE meta SET value = json_set(value, '$.published.text', 'Snaefell is the island''s only summit over 600 metres. On a sufficiently clear day, people on top can look across the Irish Sea towards England, Ireland, Scotland and Wales.')
WHERE key = 'fact-review/isle-of-man' AND json_extract(value, '$.published.text') = 'Snaefell is the island''s only summit over 2,000 feet. On a sufficiently clear day, people on top can look across the Irish Sea towards England, Ireland, Scotland and Wales.';
UPDATE meta SET value = json_set(value, '$.choice', '201ed2ba17f641eea20165a5')
WHERE key = 'fact-review/isle-of-man' AND json_extract(value, '$.choice') = '6c326365b3778290f154195d';
UPDATE meta SET value = json_set(value, '$.published.text', 'Crowley''s Ridge runs for about 240 kilometres through otherwise flat Mississippi floodplain, from southeastern Missouri to Helena in Arkansas.')
WHERE key = 'fact-review/us-state-ar' AND json_extract(value, '$.published.text') = 'Crowley''s Ridge runs for about 150 miles through otherwise flat Mississippi floodplain, from southeastern Missouri to Helena in Arkansas.';
UPDATE meta SET value = json_set(value, '$.choice', '62b2ae9a2f4b34cd0375c7a4')
WHERE key = 'fact-review/us-state-ar' AND json_extract(value, '$.choice') = '9f80f02f24033d45676096e1';
UPDATE meta SET value = json_set(value, '$.published.text', 'Most of Delaware''s border with Pennsylvania follows an arc drawn about 19 kilometres from the courthouse in New Castle.')
WHERE key = 'fact-review/us-state-de' AND json_extract(value, '$.published.text') = 'Most of Delaware''s border with Pennsylvania follows an arc drawn about twelve miles from the courthouse in New Castle.';
UPDATE meta SET value = json_set(value, '$.choice', 'ae8800f599de44adeb0e3b1e')
WHERE key = 'fact-review/us-state-de' AND json_extract(value, '$.choice') = '5bb36969340ca94cc977839d';
UPDATE meta SET value = json_set(value, '$.published.text', 'Mount Sunflower, the highest ground in Kansas, is on the gently rising plains near Colorado. It stands more than 900 metres higher than the state''s low point in the east.')
WHERE key = 'fact-review/us-state-ks' AND json_extract(value, '$.published.text') = 'Mount Sunflower, the highest ground in Kansas, is on the gently rising plains near Colorado. It stands over 3,000 feet higher than the state''s low point in the east.';
UPDATE meta SET value = json_set(value, '$.choice', '10cd125d5ee1afe3a532ec43')
WHERE key = 'fact-review/us-state-ks' AND json_extract(value, '$.choice') = 'a74865642a9a870281cabe1d';
UPDATE meta SET value = json_set(value, '$.published.text', 'Mount Mitchell rises to 2,037 metres in the Black Mountains, the highest summit in the Appalachian range.')
WHERE key = 'fact-review/us-state-nc' AND json_extract(value, '$.published.text') = 'Mount Mitchell rises 6,684 feet in the Black Mountains, the highest summit in the Appalachian range.';
UPDATE meta SET value = json_set(value, '$.choice', 'fba296b04590e62aa994be5c')
WHERE key = 'fact-review/us-state-nc' AND json_extract(value, '$.choice') = 'ba948151804080a4223598bc';
UPDATE meta SET value = json_set(value, '$.published.text', 'An instrument on Mount Washington recorded a wind gust of 372 kilometres per hour in 1934. The summit is only 1,917 metres high.')
WHERE key = 'fact-review/us-state-nh' AND json_extract(value, '$.published.text') = 'An instrument on Mount Washington recorded a 231 mph wind gust in 1934. The summit is only 6,288 feet high.';
UPDATE meta SET value = json_set(value, '$.choice', '840249447d9258aaeb50d670')
WHERE key = 'fact-review/us-state-nh' AND json_extract(value, '$.choice') = '73a484aa0a82e5a784599016';
UPDATE meta SET value = json_set(value, '$.published.text', 'Lake Tahoe lies more than 1,800 metres above sea level in the Sierra Nevada, with the California–Nevada boundary running through the water.')
WHERE key = 'fact-review/us-state-nv' AND json_extract(value, '$.published.text') = 'Lake Tahoe lies more than 6,000 feet above sea level in the Sierra Nevada, with the California–Nevada boundary running through the water.';
UPDATE meta SET value = json_set(value, '$.choice', '39a954f928f674be3a29dbf9')
WHERE key = 'fact-review/us-state-nv' AND json_extract(value, '$.choice') = '7b8978842fb3f7388d6f3ceb';
UPDATE meta SET value = json_set(value, '$.published.text', 'Crater Lake fills part of the caldera left by the collapse of Mount Mazama. At roughly 592 metres deep, it is the deepest lake in the United States.')
WHERE key = 'fact-review/us-state-or' AND json_extract(value, '$.published.text') = 'Crater Lake fills part of the caldera left by the collapse of Mount Mazama. At roughly 1,943 feet deep, it is the deepest lake in the United States.';
UPDATE meta SET value = json_set(value, '$.choice', '275bc6bf1c419f200da40f4e')
WHERE key = 'fact-review/us-state-or' AND json_extract(value, '$.choice') = 'f0b8cfddeae228e9b035c813';
UPDATE meta SET value = json_set(value, '$.published.text', 'At 2,667 metres, Guadalupe Peak is the highest point in Texas. It stands in mountains near the New Mexico border.')
WHERE key = 'fact-review/us-state-tx' AND json_extract(value, '$.published.text') = 'At 8,751 feet, Guadalupe Peak is the highest point in Texas. It stands in mountains near the New Mexico border.';
UPDATE meta SET value = json_set(value, '$.choice', 'd7eb7d3d14da54c8f1ee7aa1')
WHERE key = 'fact-review/us-state-tx' AND json_extract(value, '$.choice') = '0bc5d08ebc267cee11655d90';
UPDATE meta SET value = json_set(value, '$.published.text', 'The Long Trail follows the Green Mountains for about 438 kilometres, all the way from Massachusetts to Canada. The Appalachian Trail shares roughly its southern 160 kilometres before turning east towards New Hampshire.')
WHERE key = 'fact-review/us-state-vt' AND json_extract(value, '$.published.text') = 'The Long Trail follows the Green Mountains for 272 miles, all the way from Massachusetts to Canada. The Appalachian Trail shares roughly its southern 100 miles before turning east towards New Hampshire.';
UPDATE meta SET value = json_set(value, '$.choice', 'a05087a0f93d59d35353048b')
WHERE key = 'fact-review/us-state-vt' AND json_extract(value, '$.choice') = 'be43b1c9042a6f5c7560b1a3';
