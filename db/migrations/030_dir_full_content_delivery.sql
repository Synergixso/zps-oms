-- 030 — Full-content delivery of Daily Incident Reports by in-application inbox, email and SMS (owner directive of
-- 30 Nov 2026; DEC-111). Extends the notification engine (DEC-107) and the DIR (DEC-108); replaces nothing.
--
--  * daily_reports.classification: the information classification the reporting officer gives the report. It decides,
--    through the owner-configured channel policy (app_settings dir.channel_policy.*), whether the report may leave
--    ZPS-OMS by email or SMS. Existing reports become RESTRICTED, which the default policy keeps in the application.
--  * daily_report_messages: the authoritative text of one DIR send (submission, resubmission, forwarding or
--    escalation), composed ONCE. Email and SMS deliver exactly this text; its SHA-256 is checked before every send.
--  * daily_report_message_targets: one row per recipient officer of a send, linking the recipient office row and the
--    notification event whose deliveries (IN_APP, EMAIL, SMS) are tracked independently.
--  * notification_events.sms_text: MEDIUMTEXT, so a multipart SMS is never truncated to fit a column.
--  * notification_events.content_sha256: hash of the authoritative text for full-content events.
--  * notification_deliveries: channel IN_APP (the DIR inbox; recorded, never dispatched) and status WITHHELD (a
--    channel refused by the classification policy or a send-time check, with the reason; never silently replaced).

ALTER TABLE daily_reports ADD COLUMN classification VARCHAR(16) NOT NULL DEFAULT 'RESTRICTED'
  CHECK (classification IN ('UNCLASSIFIED','RESTRICTED','CONFIDENTIAL'));

ALTER TABLE notification_events MODIFY sms_text MEDIUMTEXT NOT NULL, ADD COLUMN content_sha256 CHAR(64) NULL;

ALTER TABLE notification_deliveries
  MODIFY channel VARCHAR(8) NOT NULL CHECK (channel IN ('EMAIL','SMS','IN_APP')),
  MODIFY status VARCHAR(20) NOT NULL CHECK (status IN ('QUEUED','PROCESSING','SUBMITTED','PROVIDER_ACCEPTED','DELIVERED','FAILED','RETRY_PENDING','PERMANENTLY_FAILED','SKIPPED','CANCELLED','UNKNOWN','WITHHELD'));

CREATE TABLE daily_report_messages (
  id                 VARCHAR(40)   NOT NULL PRIMARY KEY,
  report_id          VARCHAR(40)   NOT NULL,
  kind               VARCHAR(10)   NOT NULL CHECK (kind IN ('SUBMIT','RESUBMIT','FORWARD','ESCALATE','URGENT')),
  sender_user_id     VARCHAR(40)   NOT NULL,
  sender_designation VARCHAR(300)  NOT NULL,
  classification     VARCHAR(16)   NOT NULL,
  subject            VARCHAR(200)  NOT NULL,
  body_text          MEDIUMTEXT    NOT NULL,
  body_sha256        CHAR(64)      NOT NULL,
  sms_encoding       VARCHAR(6)    NOT NULL CHECK (sms_encoding IN ('GSM-7','UCS-2')),
  sms_parts          INT           NOT NULL,
  created_at         CHAR(24)      NOT NULL,
  CONSTRAINT fk_drm_report FOREIGN KEY (report_id) REFERENCES daily_reports(id),
  CONSTRAINT fk_drm_sender FOREIGN KEY (sender_user_id) REFERENCES users(id),
  INDEX ix_drm_report (report_id, created_at)
) ENGINE=InnoDB;

CREATE TABLE daily_report_message_targets (
  id            VARCHAR(40)  NOT NULL PRIMARY KEY,
  message_id    VARCHAR(40)  NOT NULL,
  recipient_id  VARCHAR(40)  NOT NULL,
  position_id   VARCHAR(40)  NOT NULL,
  user_id       VARCHAR(40)  NOT NULL,
  event_id      VARCHAR(40)  NULL,
  created_at    CHAR(24)     NOT NULL,
  CONSTRAINT uq_drmt_message_user UNIQUE (message_id, user_id),
  CONSTRAINT uq_drmt_event UNIQUE (event_id),
  CONSTRAINT fk_drmt_message FOREIGN KEY (message_id) REFERENCES daily_report_messages(id),
  CONSTRAINT fk_drmt_recipient FOREIGN KEY (recipient_id) REFERENCES daily_report_recipients(id),
  CONSTRAINT fk_drmt_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_drmt_event FOREIGN KEY (event_id) REFERENCES notification_events(id)
) ENGINE=InnoDB;

-- Owner-configurable policy (PENDING CONFIRMATION by the Service): which classifications may leave ZPS-OMS by which
-- channel. Default: only UNCLASSIFIED reports go by email and SMS.
INSERT IGNORE INTO app_settings (`key`, value, description) VALUES
  ('dir.channel_policy.UNCLASSIFIED', 'EMAIL,SMS', 'External channels permitted for UNCLASSIFIED Daily Incident Reports (DEC-111)'),
  ('dir.channel_policy.RESTRICTED', '', 'External channels permitted for RESTRICTED Daily Incident Reports (DEC-111)'),
  ('dir.channel_policy.CONFIDENTIAL', '', 'External channels permitted for CONFIDENTIAL Daily Incident Reports (DEC-111)'),
  ('dir.sms_max_parts', '0', 'Largest DIR SMS in parts; 0 = no limit. A longer report is withheld from SMS, never truncated (DEC-111)'),
  ('dir.sms_require_verified_phone', '0', 'Send DIR SMS only to mobile numbers verified by OTP (DEC-111)');
