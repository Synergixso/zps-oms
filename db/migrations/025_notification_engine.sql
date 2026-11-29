-- 025 — Unified notification engine: email and SMS (owner directive of 29 Nov 2026, Part III; DEC-107).
--
-- Design (transactional outbox):
--  * notification_events: one row per notification event for one recipient, written in the SAME transaction as the
--    business change that caused it. `event_key` is the idempotency key: raising the same event twice is a no-op.
--    The rendered subject and texts are stored, so a retry sends exactly what was first decided. Templates never
--    put sensitive details in email or SMS: the text names the reference and points to the authenticated application.
--  * notification_deliveries: one row per channel (EMAIL, SMS) per event — UNIQUE(event_id, channel) makes a duplicate
--    delivery impossible. Each channel is processed, retried and finalised independently: one failing channel never
--    blocks the other, and a delivery that succeeded is never sent again.
--  * notification_delivery_attempts: every provider call, with its outcome (append-only history).
-- External channels stay DISABLED until the platform owner configures and enables them (settings below). Provider
-- secrets are NEVER stored here: they are read from environment variables only.

CREATE TABLE notification_events (
  id              VARCHAR(40)  NOT NULL PRIMARY KEY,
  event_key       VARCHAR(160) NOT NULL,
  template_code   VARCHAR(40)  NOT NULL,
  user_id         VARCHAR(40)  NULL,
  personnel_id    VARCHAR(40)  NULL,
  notification_id VARCHAR(40)  NULL,
  subject         VARCHAR(200) NOT NULL,
  email_text      TEXT         NOT NULL,
  sms_text        VARCHAR(480) NOT NULL,
  link            VARCHAR(200) NULL,
  source_type     VARCHAR(40)  NULL,
  source_id       VARCHAR(40)  NULL,
  created_at      CHAR(24)     NOT NULL,
  CONSTRAINT uq_ne_key UNIQUE (event_key),
  CONSTRAINT fk_ne_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_ne_personnel FOREIGN KEY (personnel_id) REFERENCES personnel_records(id),
  CONSTRAINT fk_ne_notification FOREIGN KEY (notification_id) REFERENCES notifications(id),
  CONSTRAINT ck_ne_recipient CHECK (user_id IS NOT NULL OR personnel_id IS NOT NULL),
  INDEX ix_ne_source (source_type, source_id),
  INDEX ix_ne_created (created_at)
) ENGINE=InnoDB;

CREATE TABLE notification_deliveries (
  id                VARCHAR(40)  NOT NULL PRIMARY KEY,
  event_id          VARCHAR(40)  NOT NULL,
  channel           VARCHAR(5)   NOT NULL CHECK (channel IN ('EMAIL','SMS')),
  address           VARCHAR(160) NULL,
  status            VARCHAR(20)  NOT NULL CHECK (status IN ('QUEUED','PROCESSING','PROVIDER_ACCEPTED','DELIVERED','FAILED','RETRY_PENDING','PERMANENTLY_FAILED','SKIPPED')),
  provider          VARCHAR(30)  NULL,
  provider_ref      VARCHAR(120) NULL,
  attempts          INT          NOT NULL DEFAULT 0,
  next_attempt_at   CHAR(24)     NOT NULL,
  claim_token       VARCHAR(40)  NULL,
  claimed_at        CHAR(24)     NULL,
  last_error        VARCHAR(300) NULL,
  provider_response VARCHAR(500) NULL,
  submitted_at      CHAR(24)     NULL,
  delivered_at      CHAR(24)     NULL,
  created_at        CHAR(24)     NOT NULL,
  updated_at        CHAR(24)     NOT NULL,
  CONSTRAINT uq_nd_event_channel UNIQUE (event_id, channel),
  CONSTRAINT fk_nd_event FOREIGN KEY (event_id) REFERENCES notification_events(id),
  INDEX ix_nd_due (status, next_attempt_at),
  INDEX ix_nd_provider_ref (provider, provider_ref),
  INDEX ix_nd_claim (claim_token)
) ENGINE=InnoDB;

CREATE TABLE notification_delivery_attempts (
  id                VARCHAR(40)  NOT NULL PRIMARY KEY,
  delivery_id       VARCHAR(40)  NOT NULL,
  attempt_no        INT          NOT NULL,
  started_at        CHAR(24)     NOT NULL,
  finished_at       CHAR(24)     NOT NULL,
  outcome           VARCHAR(20)  NOT NULL CHECK (outcome IN ('ACCEPTED','RETRYABLE_ERROR','PERMANENT_ERROR','DELIVERED','UNDELIVERED')),
  error             VARCHAR(300) NULL,
  provider_response VARCHAR(500) NULL,
  CONSTRAINT fk_nda_delivery FOREIGN KEY (delivery_id) REFERENCES notification_deliveries(id),
  CONSTRAINT uq_nda_attempt UNIQUE (delivery_id, attempt_no, outcome)
) ENGINE=InnoDB;

-- Non-secret channel settings (editable by the platform owner). Secrets: ZPS_SMTP_USERNAME, ZPS_SMTP_PASSWORD,
-- ZPS_BEEM_API_KEY, ZPS_BEEM_SECRET_KEY, ZPS_AT_API_KEY, ZPS_SMS_CALLBACK_TOKEN (environment only).
INSERT IGNORE INTO app_settings (`key`, value, description) VALUES
  ('notify.email.enabled', '0', 'Email channel on (1) or off (0). Off until the platform owner configures SMTP and enables it (DEC-107).'),
  ('notify.sms.enabled', '0', 'SMS channel on (1) or off (0). Off until the platform owner configures a provider and enables it (DEC-107).'),
  ('notify.max_attempts', '5', 'Maximum delivery attempts per channel before a delivery is marked permanently failed.'),
  ('notify.app_base_url', '', 'Public base URL of the application used in email links, e.g. https://zps-oms.example (empty: relative paths only).'),
  ('smtp.host', '', 'SMTP server host name.'),
  ('smtp.port', '587', 'SMTP server port.'),
  ('smtp.security', 'STARTTLS', 'SMTP connection security: STARTTLS, SSL (implicit TLS) or NONE (local test servers only).'),
  ('smtp.from_address', '', 'Sender email address.'),
  ('smtp.from_name', 'ZPS-OMS', 'Sender display name.'),
  ('smtp.reply_to', '', 'Reply-to address (optional).'),
  ('smtp.timeout_ms', '15000', 'SMTP connection timeout in milliseconds.'),
  ('sms.provider', '', 'SMS provider: BEEM or AFRICASTALKING (empty: none configured).'),
  ('sms.sender_id', '', 'Registered sender ID (alphanumeric, at most 11 characters) approved by the provider.'),
  ('sms.country_code', '260', 'Country calling code used to convert local numbers (Zambia: 260).'),
  ('sms.timeout_ms', '15000', 'SMS provider API timeout in milliseconds.'),
  ('sms.at_username', '', 'Africa''s Talking application username (the API key is an environment variable).');
