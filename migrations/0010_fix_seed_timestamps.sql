-- 0010: Correct seeded reset timestamps to the X Snowflake ground truth
-- 修正种子数据的重置时间戳，以 X 推文 Snowflake ID 解码值为准
-- (event time = (status_id >> 22) + 1288834974657 ms). data/historical-resets.json already holds these values;
-- migration 0002 was applied to production with earlier, inaccurate values.

UPDATE resets SET reset_at = '2026-05-21T05:25:12Z' WHERE event_uid = 'evt-20261021-01';
UPDATE resets SET reset_at = '2026-05-22T04:31:23Z' WHERE event_uid = 'evt-20261022-01';
UPDATE resets SET reset_at = '2026-11-06T23:57:39Z' WHERE event_uid = 'evt-20261107-01';
UPDATE resets SET reset_at = '2026-11-13T23:13:18Z' WHERE event_uid = 'evt-20261114-01';
UPDATE resets SET reset_at = '2026-11-17T23:38:48Z' WHERE event_uid = 'evt-20261117-01';
UPDATE resets SET reset_at = '2026-11-21T09:18:53Z' WHERE event_uid = 'evt-20261121-01';
UPDATE resets SET reset_at = '2026-11-26T07:19:24Z' WHERE event_uid = 'evt-20261126-01';
UPDATE resets SET reset_at = '2026-12-01T06:19:52Z' WHERE event_uid = 'evt-20261201-01';
