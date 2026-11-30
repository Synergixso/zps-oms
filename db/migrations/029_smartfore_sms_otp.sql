-- 029 — Smartfore Lending Bulk SMS gateway, OTP, encrypted secrets, configurable templates and bulk SMS
-- (owner directive of 29 Nov 2026; DEC-110). Extends the notification engine of DEC-107; replaces nothing.
--
--  * secret_store: provider credentials entered on the configuration page, encrypted with AES-256-GCM under a master
--    key held only in the environment (ZPS_SECRETS_KEY). Only a 4-character hint is readable; the value is never
--    returned to a page, log or audit event. Without the master key no secret can be stored here (environment
--    variables remain the alternative).
--  * notification_deliveries: SUBMITTED (handed to the provider, network acceptance not yet confirmed), CANCELLED and
--    UNKNOWN. Smartfore confirms only network acceptance ("sent"), never handset delivery: DELIVERED is not used for it.
--  * otp_requests: the provider keeps the code; ZPS-OMS stores only the provider request id, a hash and hint of the
--    phone number, the purpose, status and attempt counts — NEVER the code.
--  * personnel_records.phone_verified_at: phone ownership verified by OTP (grants no role or authority).
--  * notification_template_overrides: subject and SMS text editable without code changes (placeholders only).
--  * bulk_sms_campaigns / bulk_sms_batches: controlled administrative bulk SMS (scope, purpose, confirmation, provider
--    send ids of each batch of at most 1,000 numbers).

CREATE TABLE secret_store (
  name        VARCHAR(60)  NOT NULL PRIMARY KEY,
  ciphertext  TEXT         NOT NULL,
  iv          VARCHAR(32)  NOT NULL,
  auth_tag    VARCHAR(32)  NOT NULL,
  hint        VARCHAR(8)   NOT NULL,
  updated_by  VARCHAR(40)  NOT NULL,
  updated_at  CHAR(24)     NOT NULL,
  CONSTRAINT fk_secret_by FOREIGN KEY (updated_by) REFERENCES users(id)
) ENGINE=InnoDB;

ALTER TABLE notification_deliveries
  MODIFY status VARCHAR(20) NOT NULL CHECK (status IN ('QUEUED','PROCESSING','SUBMITTED','PROVIDER_ACCEPTED','DELIVERED','FAILED','RETRY_PENDING','PERMANENTLY_FAILED','SKIPPED','CANCELLED','UNKNOWN'));

ALTER TABLE notification_delivery_attempts
  MODIFY outcome VARCHAR(20) NOT NULL CHECK (outcome IN ('ACCEPTED','SUBMITTED','RETRYABLE_ERROR','PERMANENT_ERROR','DELIVERED','UNDELIVERED','CANCELLED','UNKNOWN'));

CREATE TABLE otp_requests (
  id                  VARCHAR(40)  NOT NULL PRIMARY KEY,
  user_id             VARCHAR(40)  NOT NULL,
  purpose             VARCHAR(24)  NOT NULL CHECK (purpose IN ('PHONE_VERIFICATION','SENSITIVE_OPERATION')),
  phone_hash          CHAR(64)     NOT NULL,
  phone_hint          VARCHAR(8)   NOT NULL,
  provider            VARCHAR(20)  NOT NULL,
  provider_request_id VARCHAR(40)  NULL,
  status              VARCHAR(12)  NOT NULL CHECK (status IN ('SENT','VERIFIED','FAILED','EXPIRED','LOCKED','SUPERSEDED')),
  attempts            INT          NOT NULL DEFAULT 0,
  last_reason         VARCHAR(30)  NULL,
  expires_at          CHAR(24)     NOT NULL,
  created_at          CHAR(24)     NOT NULL,
  verified_at         CHAR(24)     NULL,
  CONSTRAINT fk_otp_user FOREIGN KEY (user_id) REFERENCES users(id),
  INDEX ix_otp_user_created (user_id, created_at),
  INDEX ix_otp_phone_created (phone_hash, created_at)
) ENGINE=InnoDB;

ALTER TABLE personnel_records ADD COLUMN phone_verified_at CHAR(24) NULL, ADD COLUMN phone_verified_hash CHAR(64) NULL;

CREATE TABLE notification_template_overrides (
  code       VARCHAR(40)  NOT NULL PRIMARY KEY,
  subject    VARCHAR(200) NOT NULL,
  sms_text   VARCHAR(320) NOT NULL,
  updated_by VARCHAR(40)  NOT NULL,
  updated_at CHAR(24)     NOT NULL,
  CONSTRAINT fk_nto_by FOREIGN KEY (updated_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE bulk_sms_campaigns (
  id              VARCHAR(40)  NOT NULL PRIMARY KEY,
  reference       VARCHAR(24)  NOT NULL,
  created_by      VARCHAR(40)  NOT NULL,
  scope_unit_id   VARCHAR(40)  NOT NULL,
  purpose         VARCHAR(24)  NOT NULL CHECK (purpose IN ('ADMIN_NOTICE','MEETING','TRAINING','SYSTEM_SERVICE')),
  message         VARCHAR(320) NOT NULL,
  recipients      INT          NOT NULL,
  without_phone   INT          NOT NULL DEFAULT 0,
  accepted        INT          NOT NULL DEFAULT 0,
  skipped         INT          NOT NULL DEFAULT 0,
  credits_used    INT          NOT NULL DEFAULT 0,
  status          VARCHAR(12)  NOT NULL CHECK (status IN ('SUBMITTED','PARTIAL','FAILED','CANCELLED')),
  provider        VARCHAR(20)  NOT NULL,
  created_at      CHAR(24)     NOT NULL,
  CONSTRAINT uq_bsc_reference UNIQUE (reference),
  CONSTRAINT fk_bsc_by FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT fk_bsc_unit FOREIGN KEY (scope_unit_id) REFERENCES org_units(id)
) ENGINE=InnoDB;

CREATE TABLE bulk_sms_batches (
  id               VARCHAR(40)  NOT NULL PRIMARY KEY,
  campaign_id      VARCHAR(40)  NOT NULL,
  seq              INT          NOT NULL,
  numbers          INT          NOT NULL,
  provider_send_id VARCHAR(40)  NULL,
  accepted         INT          NOT NULL DEFAULT 0,
  skipped          INT          NOT NULL DEFAULT 0,
  sent             INT          NULL,
  failed           INT          NULL,
  provider_status  VARCHAR(20)  NULL,
  error            VARCHAR(300) NULL,
  last_checked_at  CHAR(24)     NULL,
  created_at       CHAR(24)     NOT NULL,
  CONSTRAINT uq_bsb_seq UNIQUE (campaign_id, seq),
  CONSTRAINT fk_bsb_campaign FOREIGN KEY (campaign_id) REFERENCES bulk_sms_campaigns(id)
) ENGINE=InnoDB;

INSERT IGNORE INTO app_settings (`key`, value, description) VALUES
  ('sms.smartfore_base_url', 'https://bulksms.smartforelending.com/api/bulk/v1', 'Smartfore Lending Bulk SMS API base URL (published documentation).'),
  ('sms.fallback_provider', '', 'Second SMS provider used when the primary provider fails at account or service level (empty: none).'),
  ('sms.daily_limit', '500', 'Maximum SMS submitted per day (provider account limit; new Smartfore accounts: 500).'),
  ('sms.rate_per_minute', '100', 'Maximum SMS provider requests per minute (Smartfore documents 120).'),
  ('sms.status_poll_minutes', '10', 'Minimum minutes between send-status checks of a submitted SMS.'),
  ('sms.low_credit_threshold', '100', 'Technical administrators are alerted when the provider balance falls below this number of credits.'),
  ('sms.approved_sender_ids', '', 'Sender names the provider reports as approved (refreshed by the balance check). Sending with any other sender ID is refused.'),
  ('sms.last_success_at', '', 'Last successful provider API call (set automatically).'),
  ('sms.last_error', '', 'Last provider API error (set automatically; never contains credentials).'),
  ('sms.last_balance', '', 'Last provider balance seen (set automatically).'),
  ('sms.rate_limit', '', 'Last rate-limit headers seen from the provider (set automatically).'),
  ('sms.activation.provider_verified', '0', 'Production activation: provider business identity, privacy policy and data processing terms verified (1/0).'),
  ('sms.activation.sender_approved', '0', 'Production activation: institutional sender ID approved through the provider (1/0).'),
  ('sms.activation.institutional_approval', '0', 'Production activation: Service authority to transmit institutional messages and data protection obligations confirmed (1/0).'),
  ('otp.enabled', '0', 'SMS one-time passcodes on (1) or off (0).'),
  ('otp.brand', '', 'Approved application brand name shown in the OTP SMS (2 to 20 letters, digits or spaces).'),
  ('otp.length', '6', 'OTP length, 4 to 8 digits (provider default 6).'),
  ('otp.expires_minutes', '5', 'OTP validity, 1 to 10 minutes (provider default 5).'),
  ('otp.daily_per_user', '10', 'Maximum OTP requests per user per day (application limit, in addition to the provider limits).');
