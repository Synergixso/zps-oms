-- 027 — Operational deployment management: types, calendar-month durations, recall, revised dates and reminders
-- (owner directive of 29 Nov 2026, Part V; DEC-109).
--
-- A deployment is the existing ADMINISTRATIVE duty-area assignment (personnel_assignments): no route, position, plan,
-- VVIP schedule, protective detail or intelligence is recorded anywhere. This migration adds:
--  * deployment_type and duration_months: the type sets a default duration in CALENDAR MONTHS (configurable);
--  * expected_end_date: the expected completion date (commencement + duration). Reaching it never ends an assignment:
--    completion, extension or recall is always a recorded, authorised decision;
--  * close_reason RECALLED (a recall follows the same tenure-or-approved-exception rule as a release);
--  * deployment_date_revisions: every authorised change of the expected completion date, with its reason.

ALTER TABLE personnel_assignments
  ADD COLUMN deployment_type VARCHAR(24) NULL CHECK (deployment_type IS NULL OR deployment_type IN ('PLATOON_MOVEMENT','PRESIDENTIAL_DUTIES','SPECIAL_DUTIES','MINING_SECURITY','OTHER_OPERATIONAL','EXTENDED')),
  ADD COLUMN duration_months INT NULL CHECK (duration_months IS NULL OR duration_months BETWEEN 1 AND 120),
  ADD COLUMN expected_end_date CHAR(10) NULL,
  MODIFY close_reason VARCHAR(16) NULL CHECK (close_reason IN ('TRANSFERRED','RELEASED','COMPLETED','CANCELLED','RECALLED'));

CREATE INDEX ix_pas_expected_end ON personnel_assignments (status, expected_end_date);
CREATE INDEX ix_pas_commencement ON personnel_assignments (status, commencement_date);

CREATE TABLE deployment_date_revisions (
  id                VARCHAR(40)  NOT NULL PRIMARY KEY,
  assignment_id     VARCHAR(40)  NOT NULL,
  previous_end_date CHAR(10)     NULL,
  new_end_date      CHAR(10)     NOT NULL,
  reason            VARCHAR(500) NOT NULL,
  decided_by        VARCHAR(40)  NOT NULL,
  decided_unit_id   VARCHAR(40)  NOT NULL,
  decided_at        CHAR(24)     NOT NULL,
  CONSTRAINT fk_ddr_assignment FOREIGN KEY (assignment_id) REFERENCES personnel_assignments(id),
  CONSTRAINT fk_ddr_by FOREIGN KEY (decided_by) REFERENCES users(id),
  CONSTRAINT fk_ddr_unit FOREIGN KEY (decided_unit_id) REFERENCES org_units(id),
  INDEX ix_ddr_assignment (assignment_id, decided_at)
) ENGINE=InnoDB;

-- Default durations from the owner directive (normal Platoon movement 3 months; other standard operational assignments
-- 6 months; extended assignments 12 months and above). All configurable.
INSERT IGNORE INTO app_settings (`key`, value, description) VALUES
  ('deployment.duration_months.PLATOON_MOVEMENT', '3', 'Default duration (calendar months) of a normal Platoon movement deployment.'),
  ('deployment.duration_months.PRESIDENTIAL_DUTIES', '6', 'Default duration (calendar months) of a Presidential Duties assignment (standard operational assignment).'),
  ('deployment.duration_months.SPECIAL_DUTIES', '6', 'Default duration (calendar months) of a Special Duties assignment (standard operational assignment).'),
  ('deployment.duration_months.MINING_SECURITY', '6', 'Default duration (calendar months) of a mining security management services assignment (standard operational assignment).'),
  ('deployment.duration_months.OTHER_OPERATIONAL', '6', 'Default duration (calendar months) of another standard operational assignment.'),
  ('deployment.duration_months.EXTENDED', '12', 'Default duration (calendar months) of an extended assignment (12 months and above).'),
  ('deployment.reminder_days', '7,3,1', 'Days before commencement on which the officer is reminded (comma-separated).'),
  ('deployment.completion_reminder_days', '14', 'Days before the expected completion date on which the officer and the deciding authority are told it is approaching.');
