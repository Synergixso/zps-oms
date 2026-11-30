-- 032 — Administrator-controlled officer accounts and the official General Duties structure (owner directive of
-- 30 Nov 2026; DEC-113). Additive only.
--
--  * org_units.grade / command_appointment / official_source: the published grade of a Police District (A, B; C for
--    TAZARA) or Police Station (A, B, C), the commanding appointment the Service publishes for it, and where the record
--    comes from. Empty where the Service has not published it: nothing is assumed.
--  * officer_registrations:
--      - origin SELF (the officer registered) or ADMIN_ASSISTED (created by a System Administrator on the officer's behalf);
--      - submitted_by, verification_method and verification_note record who registered the officer and how the identity
--        was verified;
--      - terms_accepted_at stays NULL for an administrator-assisted registration: the officer did not personally accept
--        the terms. admin_acknowledged_at records the administrator's acknowledgement instead;
--      - email and requested_role: the requested role is a request only, never granted automatically;
--      - APPROVED (identity verified, personnel record confirmed) and ACTIVATED (account created and enabled) are
--        separate states, with approved_by / approved_at and activated_by / activated_at;
--      - posting_level also covers Police Posts, formations and other units;
--      - an APPROVED registration awaiting activation still reserves its Service and Employee Numbers.

ALTER TABLE org_units
  ADD COLUMN grade CHAR(1) NULL CHECK (grade IS NULL OR grade IN ('A','B','C')),
  ADD COLUMN command_appointment VARCHAR(160) NULL,
  ADD COLUMN official_source VARCHAR(200) NULL;

ALTER TABLE officer_registrations
  ADD COLUMN origin VARCHAR(16) NOT NULL DEFAULT 'SELF' CHECK (origin IN ('SELF','ADMIN_ASSISTED')),
  ADD COLUMN submitted_by VARCHAR(40) NULL,
  ADD COLUMN verification_method VARCHAR(24) NULL CHECK (verification_method IS NULL OR verification_method IN ('IN_PERSON_DOCUMENTS','PERSONNEL_FILE','COMMAND_CONFIRMATION','PERSONNEL_REGISTER','OTHER')),
  ADD COLUMN verification_note VARCHAR(300) NULL,
  ADD COLUMN admin_acknowledged_at CHAR(24) NULL,
  ADD COLUMN email VARCHAR(120) NULL,
  ADD COLUMN requested_role VARCHAR(40) NULL,
  ADD COLUMN approved_by VARCHAR(40) NULL,
  ADD COLUMN approved_at CHAR(24) NULL,
  ADD COLUMN activated_by VARCHAR(40) NULL,
  ADD COLUMN activated_at CHAR(24) NULL,
  ADD CONSTRAINT fk_reg_submitted_by FOREIGN KEY (submitted_by) REFERENCES users(id),
  ADD CONSTRAINT fk_reg_approved_by FOREIGN KEY (approved_by) REFERENCES users(id),
  ADD CONSTRAINT fk_reg_activated_by FOREIGN KEY (activated_by) REFERENCES users(id),
  MODIFY terms_accepted_at CHAR(24) NULL,
  MODIFY status VARCHAR(24) NOT NULL CHECK (status IN ('PENDING_VERIFICATION','PENDING_APPROVAL','APPROVED','ACTIVATED','REJECTED','WITHDRAWN')),
  MODIFY posting_level VARCHAR(12) NOT NULL CHECK (posting_level IN ('SERVICE_HQ','DIVISION','DISTRICT','STATION','POST','FORMATION','UNIT')),
  MODIFY open_service_number VARCHAR(20) GENERATED ALWAYS AS (IF(status IN ('PENDING_VERIFICATION','PENDING_APPROVAL','APPROVED'), service_number, NULL)) STORED,
  MODIFY open_employee_number VARCHAR(20) GENERATED ALWAYS AS (IF(status IN ('PENDING_VERIFICATION','PENDING_APPROVAL','APPROVED'), employee_number, NULL)) STORED;

-- Registrations approved before this migration created their account at approval: they are ACTIVATED.
UPDATE officer_registrations SET status = 'ACTIVATED', approved_by = decided_by, approved_at = decided_at, activated_by = decided_by, activated_at = decided_at
 WHERE status = 'APPROVED' AND user_id IS NOT NULL;
