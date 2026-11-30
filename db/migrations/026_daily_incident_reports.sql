-- 026 — Daily Incident Report (DIR) (owner directive of 29 Nov 2026, Part IV; DEC-108).
--
-- A DIR is a DAILY REPORTING DOCUMENT from an officer to the immediate supervisory office, forwarded upward through the
-- authorised command and supervisory hierarchy. The Inspector General of Police is the FINAL destination: no record,
-- route or setting allows a report beyond the IG's office. Recipients are offices (DEC-074–077), resolved from the
-- officer's own office (designated reporting relationships) or, for an officer who holds no office, from the receiving
-- office configured for the officer's unit (dir_receivers) or the head office of the nearest unit that has one.
--
-- One authoritative record per officer per reporting date (UNIQUE): a report is never duplicated; each receiving office
-- has its own acknowledgement row (daily_report_recipients), and every action is an event (daily_report_events).
-- Content is administrative only and screened: no investigation, intelligence, tactical, location or equipment detail.
-- Attachments are not supported until the Service approves a malware-scanning solution (GitHub #12); supporting
-- references (reference numbers only) are allowed instead.

CREATE TABLE daily_reports (
  id                   VARCHAR(40)   NOT NULL PRIMARY KEY,
  tenant_id            VARCHAR(40)   NOT NULL,
  reference            VARCHAR(24)   NOT NULL,
  reporter_user_id     VARCHAR(40)   NOT NULL,
  reporter_personnel_id VARCHAR(40)  NOT NULL,
  reporter_position_id VARCHAR(40)   NULL,
  origin_unit_id       VARCHAR(40)   NOT NULL,
  reporting_date       CHAR(10)      NOT NULL,
  outcome              VARCHAR(24)   NOT NULL CHECK (outcome IN ('INCIDENTS','NO_REPORTABLE_INCIDENT')),
  incident_summary     TEXT          NULL,
  matters_attention    TEXT          NULL,
  supervisory_action   TEXT          NULL,
  supporting_refs      VARCHAR(200)  NULL,
  priority             VARCHAR(8)    NOT NULL DEFAULT 'ROUTINE' CHECK (priority IN ('ROUTINE','URGENT')),
  status               VARCHAR(12)   NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','SUBMITTED','RETURNED','CLOSED')),
  -- Snapshot at submission: what the officer was when the report was made (records may change later).
  service_number       VARCHAR(40)   NULL,
  rank_name            VARCHAR(80)   NULL,
  appointment          VARCHAR(200)  NULL,
  supervisor_title     VARCHAR(200)  NULL,
  submissions          INT           NOT NULL DEFAULT 0,
  version              INT           NOT NULL DEFAULT 1,
  submitted_at         CHAR(24)      NULL,
  created_at           CHAR(24)      NOT NULL,
  updated_at           CHAR(24)      NOT NULL,
  CONSTRAINT uq_dir_reference UNIQUE (reference),
  CONSTRAINT uq_dir_officer_day UNIQUE (reporter_user_id, reporting_date),
  CONSTRAINT fk_dir_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  CONSTRAINT fk_dir_user FOREIGN KEY (reporter_user_id) REFERENCES users(id),
  CONSTRAINT fk_dir_personnel FOREIGN KEY (reporter_personnel_id) REFERENCES personnel_records(id),
  CONSTRAINT fk_dir_position FOREIGN KEY (reporter_position_id) REFERENCES command_positions(id),
  CONSTRAINT fk_dir_unit FOREIGN KEY (origin_unit_id) REFERENCES org_units(id),
  CONSTRAINT ck_dir_summary CHECK (outcome = 'NO_REPORTABLE_INCIDENT' OR incident_summary IS NOT NULL),
  INDEX ix_dir_date_status (reporting_date, status),
  INDEX ix_dir_unit_date (origin_unit_id, reporting_date)
) ENGINE=InnoDB;

CREATE TABLE daily_report_recipients (
  id                VARCHAR(40)  NOT NULL PRIMARY KEY,
  report_id         VARCHAR(40)  NOT NULL,
  position_id       VARCHAR(40)  NOT NULL,
  relationship_id   VARCHAR(40)  NULL,
  recipient_kind    VARCHAR(10)  NOT NULL CHECK (recipient_kind IN ('PRIMARY','PARALLEL','FORWARDED','ESCALATED')),
  status            VARCHAR(12)  NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACKNOWLEDGED','RETURNED','FORWARDED','CLOSED')),
  forwarded_from_id VARCHAR(40)  NULL,
  acknowledged_at   CHAR(24)     NULL,
  acknowledged_by   VARCHAR(40)  NULL,
  decided_at        CHAR(24)     NULL,
  decided_by        VARCHAR(40)  NULL,
  decision_note     VARCHAR(1000) NULL,
  created_at        CHAR(24)     NOT NULL,
  updated_at        CHAR(24)     NOT NULL,
  CONSTRAINT uq_drr_office UNIQUE (report_id, position_id),
  CONSTRAINT fk_drr_report FOREIGN KEY (report_id) REFERENCES daily_reports(id),
  CONSTRAINT fk_drr_position FOREIGN KEY (position_id) REFERENCES command_positions(id),
  CONSTRAINT fk_drr_rel FOREIGN KEY (relationship_id) REFERENCES reporting_relationships(id),
  CONSTRAINT fk_drr_from FOREIGN KEY (forwarded_from_id) REFERENCES daily_report_recipients(id),
  CONSTRAINT fk_drr_ack FOREIGN KEY (acknowledged_by) REFERENCES users(id),
  CONSTRAINT fk_drr_dec FOREIGN KEY (decided_by) REFERENCES users(id),
  INDEX ix_drr_position_status (position_id, status)
) ENGINE=InnoDB;

CREATE TABLE daily_report_events (
  id                VARCHAR(40)   NOT NULL PRIMARY KEY,
  report_id         VARCHAR(40)   NOT NULL,
  recipient_id      VARCHAR(40)   NULL,
  seq               INT           NOT NULL,
  action            VARCHAR(16)   NOT NULL,
  actor_user_id     VARCHAR(40)   NULL,
  actor_position_id VARCHAR(40)   NULL,
  authority         VARCHAR(12)   NULL,
  note              VARCHAR(1000) NULL,
  at                CHAR(24)      NOT NULL,
  CONSTRAINT uq_dre_seq UNIQUE (report_id, seq),
  CONSTRAINT fk_dre_report FOREIGN KEY (report_id) REFERENCES daily_reports(id),
  CONSTRAINT fk_dre_recipient FOREIGN KEY (recipient_id) REFERENCES daily_report_recipients(id),
  CONSTRAINT fk_dre_actor FOREIGN KEY (actor_user_id) REFERENCES users(id),
  CONSTRAINT fk_dre_position FOREIGN KEY (actor_position_id) REFERENCES command_positions(id)
) ENGINE=InnoDB;

-- The office that receives DIRs from officers of a unit who hold no office of their own (configurable routing).
CREATE TABLE dir_receivers (
  org_unit_id   VARCHAR(40)  NOT NULL PRIMARY KEY,
  position_id   VARCHAR(40)  NOT NULL,
  configured_by VARCHAR(40)  NOT NULL,
  configured_at CHAR(24)     NOT NULL,
  note          VARCHAR(300) NULL,
  CONSTRAINT fk_dirr_unit FOREIGN KEY (org_unit_id) REFERENCES org_units(id),
  CONSTRAINT fk_dirr_position FOREIGN KEY (position_id) REFERENCES command_positions(id),
  CONSTRAINT fk_dirr_by FOREIGN KEY (configured_by) REFERENCES users(id)
) ENGINE=InnoDB;

-- Authorised explanations for not reporting (leave, approved absence, transfer, deployment arrangements, other).
-- A missing report is never treated as misconduct by the system: it is "outstanding" until reported or explained.
CREATE TABLE dir_exemptions (
  id                   VARCHAR(40)  NOT NULL PRIMARY KEY,
  personnel_id         VARCHAR(40)  NOT NULL,
  date_from            CHAR(10)     NOT NULL,
  date_to              CHAR(10)     NOT NULL,
  category             VARCHAR(20)  NOT NULL CHECK (category IN ('LEAVE','APPROVED_ABSENCE','TRANSFER','DEPLOYMENT','OTHER')),
  explanation          VARCHAR(300) NOT NULL,
  recorded_by          VARCHAR(40)  NOT NULL,
  recorded_position_id VARCHAR(40)  NOT NULL,
  created_at           CHAR(24)     NOT NULL,
  revoked_at           CHAR(24)     NULL,
  revoked_by           VARCHAR(40)  NULL,
  CONSTRAINT fk_dex_personnel FOREIGN KEY (personnel_id) REFERENCES personnel_records(id),
  CONSTRAINT fk_dex_by FOREIGN KEY (recorded_by) REFERENCES users(id),
  CONSTRAINT fk_dex_position FOREIGN KEY (recorded_position_id) REFERENCES command_positions(id),
  CONSTRAINT fk_dex_revoked FOREIGN KEY (revoked_by) REFERENCES users(id),
  CONSTRAINT ck_dex_dates CHECK (date_to >= date_from),
  INDEX ix_dex_person_dates (personnel_id, date_from, date_to)
) ENGINE=InnoDB;

-- The official submission time is NOT known: the deadline stays empty (no reminders) until the Service confirms it.
INSERT IGNORE INTO app_settings (`key`, value, description) VALUES
  ('dir.deadline_time', '', 'Daily Incident Report submission deadline, HH:MM in Africa/Lusaka time. Empty: not configured (pending institutional confirmation); no deadline reminders are sent.'),
  ('dir.reminder_minutes_before', '60', 'Minutes before the deadline at which officers who have not reported are reminded.'),
  ('dir.supervisor_alert_minutes_after', '60', 'Minutes after the deadline at which receiving offices are told how many reports are outstanding.'),
  ('dir.ack_reminder_hours', '24', 'Hours after which a receiving office that has not acknowledged a report is reminded.'),
  ('dir.backdate_days', '7', 'How many days back an officer may submit a late report.');
