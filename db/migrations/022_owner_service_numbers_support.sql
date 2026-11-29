-- 022 — Beta environment reset directive of 29 Nov 2026 (DEC-099 … DEC-103).
--  1. Platform owner: one protected primary owner account (the developer-owner's Superadmin identity). A stored unique
--     key admits at most one owner. The owner is a platform identity, not a Police officer: it has no personnel record.
--  2. Removed accounts: an account removed in a beta reset is kept only as a non-login historical actor reference
--     (status REMOVED, no credential) so that audit and workflow history keep their actor identifiers.
--  3. Service Number categories: nine categories in two groups (four Senior Officer, five Subordinate Officer / NCO /
--     other-rank categories). Official names, codes, formats and allocation rules are NOT known to the project: the rows
--     are placeholders pending confirmation by the Service. Effective-dated Service Number history.
--  4. Officer lifecycle: DECEASED and DISMISSED employment statuses.
--  5. Technical support requests (Technical Services support model): separate from command reports and approvals.

ALTER TABLE users MODIFY status varchar(12) NOT NULL CHECK (status in ('ACTIVE','SUSPENDED','DEACTIVATED','REMOVED'));
ALTER TABLE users ADD COLUMN is_platform_owner tinyint(1) NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN owner_key tinyint AS (IF(is_platform_owner = 1, 1, NULL)) PERSISTENT;
ALTER TABLE users ADD UNIQUE KEY uq_users_single_owner (owner_key);
ALTER TABLE users ADD COLUMN removed_at char(24) DEFAULT NULL;

ALTER TABLE personnel_records MODIFY employment_status varchar(16) NOT NULL
  CHECK (employment_status in ('SERVING','ON_LEAVE','SECONDED','SUSPENDED','RETIRED','SEPARATED','DECEASED','DISMISSED'));

CREATE TABLE service_number_categories (
  code varchar(24) NOT NULL PRIMARY KEY,
  group_code varchar(12) NOT NULL CHECK (group_code in ('SENIOR','SUBORDINATE')),
  name varchar(120) NOT NULL,
  rank_scope varchar(200) NOT NULL,
  format_note varchar(200) NOT NULL,
  confirmation varchar(24) NOT NULL DEFAULT 'PENDING_CONFIRMATION' CHECK (confirmation in ('CONFIRMED','PENDING_CONFIRMATION')),
  sort_order int NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO service_number_categories (code, group_code, name, rank_scope, format_note, sort_order) VALUES
 ('SENIOR_1', 'SENIOR', 'Senior Officers — Category 1 (official name pending)', 'Group A: Assistant Superintendent and above. Category-to-rank rule pending confirmation.', 'Official prefix and format pending confirmation by the Service.', 1),
 ('SENIOR_2', 'SENIOR', 'Senior Officers — Category 2 (official name pending)', 'Group A: Assistant Superintendent and above. Category-to-rank rule pending confirmation.', 'Official prefix and format pending confirmation by the Service.', 2),
 ('SENIOR_3', 'SENIOR', 'Senior Officers — Category 3 (official name pending)', 'Group A: Assistant Superintendent and above. Category-to-rank rule pending confirmation.', 'Official prefix and format pending confirmation by the Service.', 3),
 ('SENIOR_4', 'SENIOR', 'Senior Officers — Category 4 (official name pending)', 'Group A: Assistant Superintendent and above. Category-to-rank rule pending confirmation.', 'Official prefix and format pending confirmation by the Service.', 4),
 ('SUBORDINATE_1', 'SUBORDINATE', 'Subordinate Officers — Category 1 (official name pending)', 'Group B: Constable to Chief Inspector. Category-to-rank rule pending confirmation.', 'Official prefix and format pending confirmation by the Service.', 5),
 ('SUBORDINATE_2', 'SUBORDINATE', 'Subordinate Officers — Category 2 (official name pending)', 'Group B: Constable to Chief Inspector. Category-to-rank rule pending confirmation.', 'Official prefix and format pending confirmation by the Service.', 6),
 ('SUBORDINATE_3', 'SUBORDINATE', 'Subordinate Officers — Category 3 (official name pending)', 'Group B: Constable to Chief Inspector. Category-to-rank rule pending confirmation.', 'Official prefix and format pending confirmation by the Service.', 7),
 ('SUBORDINATE_4', 'SUBORDINATE', 'Subordinate Officers — Category 4 (official name pending)', 'Group B: Constable to Chief Inspector. Category-to-rank rule pending confirmation.', 'Official prefix and format pending confirmation by the Service.', 8),
 ('SUBORDINATE_5', 'SUBORDINATE', 'Subordinate Officers — Category 5 (official name pending)', 'Group B: Constable to Chief Inspector. Category-to-rank rule pending confirmation.', 'Official prefix and format pending confirmation by the Service.', 9);

ALTER TABLE personnel_records ADD COLUMN service_number_category varchar(24) DEFAULT NULL;
ALTER TABLE personnel_records ADD CONSTRAINT fk_pr_sn_category FOREIGN KEY (service_number_category) REFERENCES service_number_categories (code);

CREATE TABLE service_number_history (
  id varchar(40) NOT NULL PRIMARY KEY,
  personnel_id varchar(40) NOT NULL,
  previous_number varchar(20) DEFAULT NULL,
  new_number varchar(20) NOT NULL,
  previous_category varchar(24) DEFAULT NULL,
  new_category varchar(24) DEFAULT NULL,
  effective_date char(10) NOT NULL,
  authorised_by varchar(40) DEFAULT NULL,
  authorising_ref varchar(60) NOT NULL,
  reason varchar(300) NOT NULL,
  created_at char(24) NOT NULL,
  KEY ix_snh_personnel (personnel_id),
  KEY ix_snh_number (new_number),
  KEY ix_snh_previous (previous_number),
  CONSTRAINT fk_snh_personnel FOREIGN KEY (personnel_id) REFERENCES personnel_records (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE support_requests (
  id varchar(40) NOT NULL PRIMARY KEY,
  reference varchar(24) NOT NULL,
  requester_id varchar(40) NOT NULL,
  requester_unit_id varchar(40) NOT NULL,
  category varchar(16) NOT NULL CHECK (category in ('SIGN_IN','ACCOUNT','DASHBOARD','MODULE_USE','ACCESS_CHANGE','OTHER')),
  summary varchar(300) NOT NULL,
  status varchar(12) NOT NULL DEFAULT 'OPEN' CHECK (status in ('OPEN','IN_PROGRESS','ESCALATED','RESOLVED','CLOSED')),
  support_unit_id varchar(40) NOT NULL,
  handler_id varchar(40) DEFAULT NULL,
  escalations int NOT NULL DEFAULT 0,
  resolution varchar(500) DEFAULT NULL,
  created_at char(24) NOT NULL,
  updated_at char(24) NOT NULL,
  closed_at char(24) DEFAULT NULL,
  UNIQUE KEY uq_sr_reference (reference),
  KEY ix_sr_requester (requester_id),
  KEY ix_sr_unit (support_unit_id, status),
  CONSTRAINT fk_sr_requester FOREIGN KEY (requester_id) REFERENCES users (id),
  CONSTRAINT fk_sr_handler FOREIGN KEY (handler_id) REFERENCES users (id),
  CONSTRAINT fk_sr_unit FOREIGN KEY (support_unit_id) REFERENCES org_units (id),
  CONSTRAINT fk_sr_requester_unit FOREIGN KEY (requester_unit_id) REFERENCES org_units (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE support_request_events (
  id varchar(40) NOT NULL PRIMARY KEY,
  request_id varchar(40) NOT NULL,
  actor_id varchar(40) NOT NULL,
  action varchar(16) NOT NULL CHECK (action in ('SUBMITTED','TAKEN','ACTION','ESCALATED','RESOLVED','REOPENED','CLOSED')),
  note varchar(500) DEFAULT NULL,
  from_unit_id varchar(40) DEFAULT NULL,
  to_unit_id varchar(40) DEFAULT NULL,
  created_at char(24) NOT NULL,
  KEY ix_sre_request (request_id),
  CONSTRAINT fk_sre_request FOREIGN KEY (request_id) REFERENCES support_requests (id),
  CONSTRAINT fk_sre_actor FOREIGN KEY (actor_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
