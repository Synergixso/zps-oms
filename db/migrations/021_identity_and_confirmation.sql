-- ZPS-OMS migration 021 — Officer identity controls and confirmation state of provisional structure
-- (outstanding-issue resolution and security hardening directive, 29 Nov 2026; DEC-096 … DEC-098).
--
-- 1. users.provisioned_by / users.password_issued_by: who created the account and who issued its outstanding
--    temporary password. Used by the four-eyes rule: the administrator who controls an account's credential can
--    never also grant it operational access, and the reverse (an administrator cannot build a proxy account).
-- 2. command_positions.confirmation / reporting_relationships.confirmation: CONFIRMED (stated by the Service) or
--    PENDING_CONFIRMATION (a provisional arrangement awaiting a Service decision, GitHub #19). A pending item works
--    as configured, is shown as provisional everywhere and is changed only by a dated, audited record.
-- 3. org_units.name_confirmed: 0 while an official unit name is still to be supplied (e.g. the Training Schools).
-- Additive only: existing rows keep their meaning (CONFIRMED / 1 by default).

ALTER TABLE users
  ADD COLUMN provisioned_by VARCHAR(40) NULL AFTER synthetic,
  ADD COLUMN password_issued_by VARCHAR(40) NULL AFTER must_change_password;

ALTER TABLE command_positions
  ADD COLUMN confirmation VARCHAR(24) NOT NULL DEFAULT 'CONFIRMED',
  ADD CONSTRAINT ck_cp_confirmation CHECK (confirmation IN ('CONFIRMED','PENDING_CONFIRMATION'));

ALTER TABLE reporting_relationships
  ADD COLUMN confirmation VARCHAR(24) NOT NULL DEFAULT 'CONFIRMED',
  ADD CONSTRAINT ck_rr_confirmation CHECK (confirmation IN ('CONFIRMED','PENDING_CONFIRMATION'));

ALTER TABLE org_units
  ADD COLUMN name_confirmed TINYINT(1) NOT NULL DEFAULT 1;
