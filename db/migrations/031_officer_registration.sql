-- 031 — Officer self-registration, Service Headquarters–rooted membership, formation membership and profile correction
-- requests (owner directive of 30 Nov 2026; DEC-112). Additive only: no existing row is changed or removed.
--
--  * personnel_records.employee_number: the officer's Employee Number, distinct from the Service Number and unique.
--    Existing records keep NULL until the number is recorded through an approved registration or by personnel staff.
--  * personnel_formation_memberships: an officer's membership of a recognised formation, kept separately from the
--    geographical posting (home unit) and with its history (valid_from / valid_to). It never changes the org tree.
--  * officer_registrations: a self-registration request. It creates NO account: an account exists only after an
--    authorised reviewer approves it. The password is stored only as a scrypt hash, and that hash is removed from the
--    request when it is decided. The status token for the applicant's own status page is stored only as a SHA-256.
--    At most one open request per Service Number and per Employee Number (generated unique columns).
--  * officer_registration_events: the request's history (submitted, phone verified, corrected, approved, rejected).
--  * otp_requests: may now belong to a registration (purpose REGISTRATION) instead of a user.
--  * profile_correction_requests: an officer asks for a verified detail to be corrected; staff decide.

ALTER TABLE personnel_records ADD COLUMN employee_number VARCHAR(20) NULL, ADD CONSTRAINT uq_personnel_employee_number UNIQUE (employee_number);

CREATE TABLE personnel_formation_memberships (
  id            VARCHAR(40)  NOT NULL PRIMARY KEY,
  personnel_id  VARCHAR(40)  NOT NULL,
  formation_id  VARCHAR(40)  NOT NULL,
  valid_from    CHAR(10)     NOT NULL,
  valid_to      CHAR(10)     NULL,
  reason        VARCHAR(200) NOT NULL,
  recorded_by   VARCHAR(40)  NULL,
  created_at    CHAR(24)     NOT NULL,
  CONSTRAINT fk_pfm_personnel FOREIGN KEY (personnel_id) REFERENCES personnel_records(id),
  CONSTRAINT fk_pfm_formation FOREIGN KEY (formation_id) REFERENCES org_units(id),
  CONSTRAINT fk_pfm_by FOREIGN KEY (recorded_by) REFERENCES users(id),
  INDEX ix_pfm_personnel (personnel_id, valid_to)
) ENGINE=InnoDB;

CREATE TABLE officer_registrations (
  id                  VARCHAR(40)  NOT NULL PRIMARY KEY,
  reference           VARCHAR(24)  NOT NULL,
  service_number      VARCHAR(20)  NOT NULL,
  employee_number     VARCHAR(20)  NOT NULL,
  rank_code           VARCHAR(12)  NOT NULL,
  full_names          VARCHAR(140) NOT NULL,
  position_title      VARCHAR(120) NOT NULL,
  posting_level       VARCHAR(12)  NOT NULL CHECK (posting_level IN ('SERVICE_HQ','DIVISION','DISTRICT','STATION')),
  posting_unit_id     VARCHAR(40)  NOT NULL,
  division_id         VARCHAR(40)  NULL,
  district_id         VARCHAR(40)  NULL,
  station_id          VARCHAR(40)  NULL,
  formation_id        VARCHAR(40)  NULL,
  phone               VARCHAR(20)  NOT NULL,
  phone_verified_at   CHAR(24)     NULL,
  password_hash       VARCHAR(255) NULL,
  status_token_hash   CHAR(64)     NOT NULL,
  client_key          CHAR(64)     NOT NULL,
  status              VARCHAR(24)  NOT NULL CHECK (status IN ('PENDING_VERIFICATION','PENDING_APPROVAL','APPROVED','REJECTED','WITHDRAWN')),
  personnel_match     VARCHAR(12)  NOT NULL DEFAULT 'NOT_FOUND' CHECK (personnel_match IN ('MATCHED','DIFFERENCES','NOT_FOUND')),
  match_notes         VARCHAR(500) NULL,
  personnel_id        VARCHAR(40)  NULL,
  user_id             VARCHAR(40)  NULL,
  decided_by          VARCHAR(40)  NULL,
  decided_at          CHAR(24)     NULL,
  decision_reason     VARCHAR(500) NULL,
  terms_accepted_at   CHAR(24)     NOT NULL,
  version             INT          NOT NULL DEFAULT 1,
  created_at          CHAR(24)     NOT NULL,
  updated_at          CHAR(24)     NOT NULL,
  open_service_number VARCHAR(20)  GENERATED ALWAYS AS (IF(status IN ('PENDING_VERIFICATION','PENDING_APPROVAL'), service_number, NULL)) STORED,
  open_employee_number VARCHAR(20) GENERATED ALWAYS AS (IF(status IN ('PENDING_VERIFICATION','PENDING_APPROVAL'), employee_number, NULL)) STORED,
  CONSTRAINT uq_reg_reference UNIQUE (reference),
  CONSTRAINT uq_reg_token UNIQUE (status_token_hash),
  CONSTRAINT uq_reg_open_sn UNIQUE (open_service_number),
  CONSTRAINT uq_reg_open_emp UNIQUE (open_employee_number),
  CONSTRAINT fk_reg_rank FOREIGN KEY (rank_code) REFERENCES ranks(code),
  CONSTRAINT fk_reg_posting FOREIGN KEY (posting_unit_id) REFERENCES org_units(id),
  CONSTRAINT fk_reg_division FOREIGN KEY (division_id) REFERENCES org_units(id),
  CONSTRAINT fk_reg_district FOREIGN KEY (district_id) REFERENCES org_units(id),
  CONSTRAINT fk_reg_station FOREIGN KEY (station_id) REFERENCES org_units(id),
  CONSTRAINT fk_reg_formation FOREIGN KEY (formation_id) REFERENCES org_units(id),
  CONSTRAINT fk_reg_personnel FOREIGN KEY (personnel_id) REFERENCES personnel_records(id),
  CONSTRAINT fk_reg_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_reg_decided_by FOREIGN KEY (decided_by) REFERENCES users(id),
  INDEX ix_reg_status (status, created_at),
  INDEX ix_reg_client (client_key, created_at)
) ENGINE=InnoDB;

CREATE TABLE officer_registration_events (
  id              VARCHAR(40)  NOT NULL PRIMARY KEY,
  registration_id VARCHAR(40)  NOT NULL,
  action          VARCHAR(24)  NOT NULL,
  actor_user_id   VARCHAR(40)  NULL,
  note            VARCHAR(500) NULL,
  at              CHAR(24)     NOT NULL,
  CONSTRAINT fk_rege_reg FOREIGN KEY (registration_id) REFERENCES officer_registrations(id),
  CONSTRAINT fk_rege_actor FOREIGN KEY (actor_user_id) REFERENCES users(id),
  INDEX ix_rege_reg (registration_id, at)
) ENGINE=InnoDB;

CREATE TABLE registration_attempts (
  client_key  CHAR(64)    NOT NULL,
  outcome     VARCHAR(16) NOT NULL,
  created_at  CHAR(24)    NOT NULL,
  INDEX ix_ra_client (client_key, created_at)
) ENGINE=InnoDB;

ALTER TABLE otp_requests
  MODIFY user_id VARCHAR(40) NULL,
  ADD COLUMN registration_id VARCHAR(40) NULL,
  ADD CONSTRAINT fk_otp_registration FOREIGN KEY (registration_id) REFERENCES officer_registrations(id),
  MODIFY purpose VARCHAR(24) NOT NULL CHECK (purpose IN ('PHONE_VERIFICATION','SENSITIVE_OPERATION','REGISTRATION')),
  ADD CONSTRAINT ck_otp_owner CHECK (user_id IS NOT NULL OR registration_id IS NOT NULL),
  ADD INDEX ix_otp_registration (registration_id, created_at);

CREATE TABLE profile_correction_requests (
  id              VARCHAR(40)  NOT NULL PRIMARY KEY,
  user_id         VARCHAR(40)  NOT NULL,
  personnel_id    VARCHAR(40)  NOT NULL,
  field           VARCHAR(20)  NOT NULL CHECK (field IN ('NAMES','RANK','SERVICE_NUMBER','EMPLOYEE_NUMBER','POSITION','POSTING','FORMATION','PHONE')),
  requested_value VARCHAR(200) NOT NULL,
  reason          VARCHAR(500) NOT NULL,
  status          VARCHAR(10)  NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','RESOLVED','DECLINED')),
  decided_by      VARCHAR(40)  NULL,
  decided_at      CHAR(24)     NULL,
  decision_note   VARCHAR(500) NULL,
  created_at      CHAR(24)     NOT NULL,
  CONSTRAINT fk_pcr_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_pcr_personnel FOREIGN KEY (personnel_id) REFERENCES personnel_records(id),
  CONSTRAINT fk_pcr_by FOREIGN KEY (decided_by) REFERENCES users(id),
  INDEX ix_pcr_status (status, created_at)
) ENGINE=InnoDB;

INSERT IGNORE INTO app_settings (`key`, value, description) VALUES
  ('registration.enabled', '1', 'Officer self-registration open on the sign-in page (DEC-112)'),
  ('registration.require_phone_otp', '1', 'Require the mobile number to be verified by SMS code before review, when OTP is available (DEC-112)');
