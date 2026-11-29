-- 023 — Official names of the three Training Wing schools (owner instruction of 29 Nov 2026; DEC-104; GitHub #19,
-- decision A, names only). Replaces the "Training School N — Official Name Pending" placeholders. The administrative
-- base is recorded in duty_station (never a tracked position). The common Second-in-Command arrangement is NOT
-- decided by this instruction and stays PENDING_CONFIRMATION. Fresh databases get the same names from seed step 022.
-- Mapping in the order given by the owner: Training School 1, 2, 3.

UPDATE org_units SET name = 'Lilayi Police College', short_name = 'Lilayi', duty_station = 'Lusaka', name_confirmed = 1,
  validation_note = 'Training Wing school. Official name and administrative base supplied by the owner (29 Nov 2026, DEC-104).'
 WHERE id = 'org_hq_ts1';
UPDATE org_units SET name = 'School of Public Order Maintenance (SPOM)', short_name = 'SPOM', duty_station = 'Kamfinsa, Kitwe', name_confirmed = 1,
  validation_note = 'Training Wing school. Official name and administrative base supplied by the owner (29 Nov 2026, DEC-104).'
 WHERE id = 'org_hq_ts2';
UPDATE org_units SET name = 'Geofrey Mukuma Paramilitary Training School (Sondela)', short_name = 'Sondela', duty_station = 'Kafue, Lusaka', name_confirmed = 1,
  validation_note = 'Training Wing school. Official name and administrative base supplied by the owner (29 Nov 2026, DEC-104).'
 WHERE id = 'org_hq_ts3';

UPDATE command_positions SET title = 'Commanding Officer, Lilayi Police College' WHERE id = 'pos_ts1_co';
UPDATE command_positions SET title = 'Commanding Officer, School of Public Order Maintenance (SPOM)' WHERE id = 'pos_ts2_co';
UPDATE command_positions SET title = 'Commanding Officer, Geofrey Mukuma Paramilitary Training School (Sondela)' WHERE id = 'pos_ts3_co';

-- The configurable position title shown on the accounts that hold those offices.
UPDATE users SET position_title = 'Commanding Officer, Lilayi Police College' WHERE position_title = 'Commanding Officer, Training School 1';
UPDATE users SET position_title = 'Commanding Officer, School of Public Order Maintenance (SPOM)' WHERE position_title = 'Commanding Officer, Training School 2';
UPDATE users SET position_title = 'Commanding Officer, Geofrey Mukuma Paramilitary Training School (Sondela)' WHERE position_title = 'Commanding Officer, Training School 3';
