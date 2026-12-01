-- 033 — Superadmin Command Centre (owner directive of 1 Dec 2026). Additive only.
--
--  * platform_alerts: technical platform alerts derived from real conditions (backups, jobs, errors, providers,
--    audit-chain checks). One row per alert_key (deduplicated); occurrences, first_seen_at and last_seen_at keep the
--    history. condition_active says whether the underlying condition still holds: acknowledging or resolving an alert
--    never changes it, and a recurrence of a RESOLVED/CLOSED alert reopens it as NEW. Never holds Police operational
--    content: descriptions are technical and built from metadata only.
--  * platform_alert_events: append-only lifecycle history (who, when, from, to, note). Every transition is also audited.
--  * audit_verifications: each explicit audit-chain verification (requested by whom, events checked, result, duration).
--    The dashboard shows the latest result and never re-verifies on page load.
--  * dashboard_preferences: one account's own Command Centre layout (widget order and visibility, density). Never
--    shared between accounts; no CSS, HTML or script is stored.

CREATE TABLE platform_alerts (
  id                VARCHAR(40)  NOT NULL PRIMARY KEY,
  reference         VARCHAR(20)  NOT NULL,
  alert_key         VARCHAR(80)  NOT NULL,
  severity          VARCHAR(14)  NOT NULL CHECK (severity IN ('CRITICAL','HIGH','MEDIUM','LOW','INFORMATIONAL')),
  title             VARCHAR(160) NOT NULL,
  description       VARCHAR(400) NOT NULL,
  source            VARCHAR(40)  NOT NULL,
  component         VARCHAR(60)  NOT NULL,
  recommended_action VARCHAR(300) NOT NULL,
  status            VARCHAR(14)  NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','ACKNOWLEDGED','ASSIGNED','INVESTIGATING','RESOLVED','CLOSED')),
  condition_active  TINYINT(1)   NOT NULL DEFAULT 1,
  occurrences       INT          NOT NULL DEFAULT 1,
  first_seen_at     CHAR(24)     NOT NULL,
  last_seen_at      CHAR(24)     NOT NULL,
  cleared_at        CHAR(24)     NULL,
  assigned_to       VARCHAR(40)  NULL,
  resolved_by       VARCHAR(40)  NULL,
  resolved_at       CHAR(24)     NULL,
  resolution_note   VARCHAR(300) NULL,
  version           INT          NOT NULL DEFAULT 1,
  CONSTRAINT uq_alert_key UNIQUE (alert_key),
  CONSTRAINT uq_alert_ref UNIQUE (reference),
  CONSTRAINT fk_alert_assignee FOREIGN KEY (assigned_to) REFERENCES users(id),
  CONSTRAINT fk_alert_resolver FOREIGN KEY (resolved_by) REFERENCES users(id),
  INDEX ix_alert_status (status, severity, last_seen_at)
) ENGINE=InnoDB;

CREATE TABLE platform_alert_events (
  id          BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
  alert_id    VARCHAR(40)  NOT NULL,
  from_status VARCHAR(14)  NULL,
  to_status   VARCHAR(14)  NOT NULL,
  actor_id    VARCHAR(40)  NULL,
  note        VARCHAR(300) NULL,
  created_at  CHAR(24)     NOT NULL,
  CONSTRAINT fk_alert_event_alert FOREIGN KEY (alert_id) REFERENCES platform_alerts(id),
  CONSTRAINT fk_alert_event_actor FOREIGN KEY (actor_id) REFERENCES users(id),
  INDEX ix_alert_event_alert (alert_id, id)
) ENGINE=InnoDB;

CREATE TABLE audit_verifications (
  id            BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
  requested_by  VARCHAR(40)  NULL,
  started_at    CHAR(24)     NOT NULL,
  duration_ms   INT          NOT NULL,
  events_checked INT         NOT NULL,
  ok            TINYINT(1)   NOT NULL,
  broken_at     BIGINT       NULL,
  CONSTRAINT fk_auditver_by FOREIGN KEY (requested_by) REFERENCES users(id),
  INDEX ix_auditver_time (started_at)
) ENGINE=InnoDB;

CREATE TABLE dashboard_preferences (
  user_id     VARCHAR(40)   NOT NULL PRIMARY KEY,
  prefs       VARCHAR(2000) NOT NULL,
  updated_at  CHAR(24)      NOT NULL,
  CONSTRAINT fk_dashpref_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;
