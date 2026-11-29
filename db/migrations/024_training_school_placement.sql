-- 024 — Placement of the Police Training Schools and College (owner instruction of 29 Nov 2026; DEC-105).
--  * Lilayi Police College: under the control of Service Headquarters; headed by a Commandant.
--  * School of Public Order Maintenance (SPOM): a component of Kamfinsa Mobile Unit Division, whose three components
--    are Central Administration, SPOM and Operations.
--  * Geoffrey Mukuma Paramilitary Training School (Sondela, "PABTA City"): a component of the Paramilitary Battalion,
--    which has the same three components.
-- Not stated, so not invented: the superior office of each school head (existing lines kept, marked
-- PENDING_CONFIRMATION), the SPOM and Sondela head titles, and which existing units belong to which component.
-- Old reporting lines are end-dated, never deleted. Every statement is a no-op where the rows do not exist (empty and
-- production databases); newly built databases get the same result from seed step 023. All moved or added units
-- are leaves, so their closure rows are rebuilt here directly.

SET @today = DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%d');
SET @now = CONCAT(DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%dT%H:%i:%s'), '.000Z');
SET @ref = 'OWNER-2026-11-29-DEC105';
SET @note = 'Owner instruction of 29 Nov 2026 (DEC-105).';

-- 1. Division names: SPOM is a component of the Division, no longer part of its name.
UPDATE org_units SET name = 'Kamfinsa Mobile Unit Division', short_name = COALESCE(short_name, 'Kamfinsa Mobile Unit')
 WHERE id = 'org_mu' AND name = 'Mobile Unit Division / SPOM, Kamfinsa';
UPDATE tenants SET name = 'Kamfinsa Mobile Unit Division' WHERE id = 't_mu' AND name = 'Mobile Unit Division / SPOM, Kamfinsa';

-- 2. Components: the existing Operations Department of the Mobile Unit becomes its confirmed Operations component.
UPDATE org_units SET name = 'Operations, Kamfinsa Mobile Unit', short_name = 'Operations', synthetic = 0, name_confirmed = 1,
       validation_note = CONCAT('Component of the Division. ', @note) WHERE id = 'org_mu_ops';
INSERT INTO org_units (id, tenant_id, code, name, short_name, unit_type, branch, status, effective_from, approval_ref, validation_note, synthetic, name_confirmed, created_at)
SELECT c.id, p.tenant_id, c.code, c.name, c.short, 'DEPARTMENT', 'FORMATION', 'ACTIVE', @today, @ref, CONCAT('Component of the Division. ', @note), 0, 1, @now
  FROM (SELECT 'org_mu_cadm' AS id, 'DP-MU-CADM' AS code, 'Central Administration, Kamfinsa Mobile Unit' AS name, 'Central Administration' AS short, 'org_mu' AS parent
        UNION ALL SELECT 'org_pmb_cadm', 'DP-PMB-CADM', 'Central Administration, Paramilitary Battalion', 'Central Administration', 'org_pmb'
        UNION ALL SELECT 'org_pmb_ops', 'DP-PMB-OPS', 'Operations, Paramilitary Battalion', 'Operations', 'org_pmb') c
  JOIN org_units p ON p.id = c.parent
 WHERE NOT EXISTS (SELECT 1 FROM org_units x WHERE x.id = c.id);

-- 3. Placement (child → parent) for the new components and the three schools.
CREATE TEMPORARY TABLE tmp_dec105 (child VARCHAR(40) PRIMARY KEY, parent VARCHAR(40) NOT NULL);
INSERT INTO tmp_dec105 VALUES ('org_mu_cadm','org_mu'), ('org_pmb_cadm','org_pmb'), ('org_pmb_ops','org_pmb'),
  ('org_hq_ts1','org_hq'), ('org_hq_ts2','org_mu'), ('org_hq_ts3','org_pmb');
DELETE t FROM tmp_dec105 t WHERE NOT EXISTS (SELECT 1 FROM org_units c WHERE c.id = t.child) OR NOT EXISTS (SELECT 1 FROM org_units p WHERE p.id = t.parent);

UPDATE org_relationships r JOIN tmp_dec105 t ON t.child = r.child_id
   SET r.effective_to = @today WHERE r.effective_to IS NULL AND r.parent_id <> t.parent;
INSERT INTO org_relationships (id, child_id, parent_id, relationship, effective_from, approval_ref, created_at)
SELECT LEFT(CONCAT('rel_dec105_', SUBSTRING(t.child, 5)), 40), t.child, t.parent, 'REPORTS_TO', @today, @ref, @now FROM tmp_dec105 t
 WHERE NOT EXISTS (SELECT 1 FROM org_relationships r WHERE r.child_id = t.child AND r.parent_id = t.parent AND r.effective_to IS NULL);

-- Closure rows of these leaf units: themselves, then every ancestor of the new parent.
DELETE c FROM org_unit_closure c JOIN tmp_dec105 t ON t.child = c.descendant_id;
INSERT INTO org_unit_closure (ancestor_id, descendant_id, depth) SELECT t.child, t.child, 0 FROM tmp_dec105 t;
INSERT INTO org_unit_closure (ancestor_id, descendant_id, depth)
SELECT c.ancestor_id, t.child, c.depth + 1 FROM tmp_dec105 t JOIN org_unit_closure c ON c.descendant_id = t.parent;

-- 4. The schools: type, branch and tenant follow the new parent; Sondela's name as spelt in this instruction.
UPDATE org_units s JOIN org_units p ON p.id = 'org_hq' SET s.unit_type = 'HQ_OFFICE', s.branch = 'HQ', s.tenant_id = p.tenant_id, s.name_confirmed = 1,
       s.validation_note = CONCAT('Police College under the control of Service Headquarters, headed by a Commandant. ', @note) WHERE s.id = 'org_hq_ts1';
UPDATE org_units s JOIN org_units p ON p.id = 'org_mu' SET s.unit_type = 'DEPARTMENT', s.branch = 'FORMATION', s.tenant_id = p.tenant_id, s.name_confirmed = 1,
       s.validation_note = CONCAT('Police Training School; one of the three components of Kamfinsa Mobile Unit Division (Central Administration, SPOM, Operations). ', @note) WHERE s.id = 'org_hq_ts2';
UPDATE org_units s JOIN org_units p ON p.id = 'org_pmb' SET s.unit_type = 'DEPARTMENT', s.branch = 'FORMATION', s.tenant_id = p.tenant_id, s.name_confirmed = 1,
       s.name = 'Geoffrey Mukuma Paramilitary Training School (Sondela)',
       s.validation_note = CONCAT('Police Training School of the Paramilitary Battalion, also known as Sondela or "PABTA City"; one of the Battalion''s three components (Central Administration, the School, Operations). ', @note) WHERE s.id = 'org_hq_ts3';

-- Rows whose tenant follows their unit (same list as the tenant move in domain/tenants).
UPDATE personnel_records x JOIN org_units o ON o.id = x.home_unit_id SET x.tenant_id = o.tenant_id WHERE o.id IN ('org_hq_ts1','org_hq_ts2','org_hq_ts3');
UPDATE operational_areas x JOIN org_units o ON o.id = x.responsible_unit_id SET x.tenant_id = o.tenant_id WHERE o.id IN ('org_hq_ts1','org_hq_ts2','org_hq_ts3');
UPDATE manpower_requests x JOIN org_units o ON o.id = x.requesting_unit_id SET x.tenant_id = o.tenant_id WHERE o.id IN ('org_hq_ts1','org_hq_ts2','org_hq_ts3');
UPDATE manpower_contributions x JOIN org_units o ON o.id = x.contributing_unit_id SET x.tenant_id = o.tenant_id WHERE o.id IN ('org_hq_ts1','org_hq_ts2','org_hq_ts3');
UPDATE personnel_assignments x JOIN org_units o ON o.id = x.responsible_unit_id SET x.tenant_id = o.tenant_id WHERE o.id IN ('org_hq_ts1','org_hq_ts2','org_hq_ts3');
UPDATE vehicles x JOIN org_units o ON o.id = x.custody_org_id SET x.tenant_id = o.tenant_id WHERE o.id IN ('org_hq_ts1','org_hq_ts2','org_hq_ts3');
UPDATE assets x JOIN org_units o ON o.id = x.custody_org_id SET x.tenant_id = o.tenant_id WHERE o.id IN ('org_hq_ts1','org_hq_ts2','org_hq_ts3');
UPDATE admin_requests x JOIN org_units o ON o.id = x.origin_org_id SET x.tenant_id = o.tenant_id WHERE o.id IN ('org_hq_ts1','org_hq_ts2','org_hq_ts3');
UPDATE maintenance_requests x JOIN org_units o ON o.id = x.org_unit_id SET x.tenant_id = o.tenant_id WHERE o.id IN ('org_hq_ts1','org_hq_ts2','org_hq_ts3');

-- 5. Head-of-school offices: Lilayi is headed by a Commandant; Sondela's spelling; superiors pending confirmation.
UPDATE command_positions SET title = 'Commandant, Lilayi Police College' WHERE id = 'pos_ts1_co';
UPDATE command_positions SET title = 'Commanding Officer, Geoffrey Mukuma Paramilitary Training School (Sondela)' WHERE id = 'pos_ts3_co';
UPDATE users SET position_title = 'Commandant, Lilayi Police College' WHERE position_title = 'Commanding Officer, Lilayi Police College';
UPDATE users SET position_title = 'Commanding Officer, Geoffrey Mukuma Paramilitary Training School (Sondela)'
 WHERE position_title = 'Commanding Officer, Geofrey Mukuma Paramilitary Training School (Sondela)';
UPDATE reporting_relationships SET confirmation = 'PENDING_CONFIRMATION'
 WHERE ended_at IS NULL AND subordinate_position_id IN ('pos_ts1_co','pos_ts2_co','pos_ts3_co');

-- 6. Training institutions follow the official names and link to the school units.
UPDATE training_institutions SET name = 'Lilayi Police College', kind = 'COLLEGE', org_unit_id = 'org_hq_ts1'
 WHERE id = 'tin_lilayi' AND EXISTS (SELECT 1 FROM org_units WHERE id = 'org_hq_ts1');
UPDATE training_institutions SET name = 'School of Public Order Maintenance (SPOM)', kind = 'SCHOOL', org_unit_id = 'org_hq_ts2'
 WHERE id = 'tin_spom' AND EXISTS (SELECT 1 FROM org_units WHERE id = 'org_hq_ts2');
INSERT INTO training_institutions (id, code, name, kind, org_unit_id, created_at)
SELECT 'tin_sondela', 'TI-SONDELA', 'Geoffrey Mukuma Paramilitary Training School (Sondela)', 'SCHOOL', 'org_hq_ts3', @now FROM org_units
 WHERE id = 'org_hq_ts3' AND NOT EXISTS (SELECT 1 FROM training_institutions WHERE id = 'tin_sondela');

DROP TEMPORARY TABLE tmp_dec105;
