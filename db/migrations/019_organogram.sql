-- ZPS-OMS migration 019 — updated organogram (Kamfinsa Mobile Unit Sections, Section Commander, DIG Administration
-- Technical Services / Training Wing) and officer records (organogram directive, 28 Nov 2026; DEC-089 … DEC-092).
--
-- 1. Unit-type rules: a formation may contain Sections directly (Technical Services, Signals, Band, Training Wing);
--    an HQ office may contain HQ offices (Technical Services Directorate → Training Wing → Training Schools).
-- 2. Officer records: serial number, official e-mail and phone on the personnel record; an officer's ACCOUNT is linked
--    to exactly one personnel record so the service number can be the sign-in identifier (users.personnel_id).
-- 3. Recruits: a separate Training Wing register. A recruit is NOT a personnel record of a serving officer and has no
--    link to any account: there is no column through which a recruit could be given a back-office login.
-- Additive only.

INSERT IGNORE INTO org_type_rules (parent_type, child_type) VALUES ('FORMATION', 'SECTION'), ('HQ_OFFICE', 'HQ_OFFICE');

ALTER TABLE personnel_records
  ADD COLUMN serial_number VARCHAR(20)  NULL AFTER service_number,
  ADD COLUMN email         VARCHAR(120) NULL AFTER first_names,
  ADD COLUMN phone         VARCHAR(20)  NULL AFTER email;

ALTER TABLE users
  ADD COLUMN personnel_id VARCHAR(40) NULL AFTER username,
  ADD CONSTRAINT uq_users_personnel UNIQUE (personnel_id),
  ADD CONSTRAINT fk_users_personnel FOREIGN KEY (personnel_id) REFERENCES personnel_records(id);

CREATE TABLE recruits (
  id               VARCHAR(40)  NOT NULL PRIMARY KEY,
  reference        VARCHAR(24)  NOT NULL UNIQUE,
  surname          VARCHAR(60)  NOT NULL,
  first_names      VARCHAR(80)  NOT NULL,
  intake           VARCHAR(30)  NOT NULL,
  training_unit_id VARCHAR(40)  NOT NULL,
  status           VARCHAR(12)  NOT NULL DEFAULT 'IN_TRAINING' CHECK (status IN ('IN_TRAINING','PASSED_OUT','WITHDRAWN')),
  synthetic        TINYINT(1)   NOT NULL DEFAULT 1,
  recorded_by      VARCHAR(40)  NOT NULL,
  created_at       CHAR(24)     NOT NULL,
  updated_at       CHAR(24)     NOT NULL,
  CONSTRAINT fk_recruit_unit FOREIGN KEY (training_unit_id) REFERENCES org_units(id),
  INDEX ix_recruit_unit (training_unit_id, status)
) ENGINE=InnoDB;
