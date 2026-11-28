-- ZPS-OMS migration 020 — Section classification and the Technical Services administration structure
-- (organisational structure, police personnel and technical administration clarification, 28 Nov 2026; DEC-093 … DEC-095).
--
-- 1. org_units.section_class: within Kamfinsa Mobile Unit both kinds of department are institutionally called "Sections",
--    but they are different categories: FUNCTIONAL (administrative / functional departments: Head of Section, Deputy Head,
--    Section Administrator) and OPERATIONAL (operational geographical Sections / areas led by a Section Commander).
--    NULL for every unit that is not a Section.
-- 2. org_units.geographic_unit_id: the geographical District a unit is located in, recorded SEPARATELY from its
--    organisational parent (a Detachment keeps its permanent Company affiliation; its District is only an association).
-- 3. technical_posts / technical_post_holders: the Technical Services and System Administration structure — a functional
--    technical reporting model from the Director – Technical Services (a command office of the DIG Administration line)
--    to Headquarters, Provincial Division, District, Formation and Station System Administrators. Deliberately a
--    separate table from command_positions: holding a technical post can never confer command authority, and command
--    offices can never confer technical privileges. Access still comes only from the application role and its scope.
-- Additive only.

ALTER TABLE org_units
  ADD COLUMN section_class VARCHAR(12) NULL AFTER unit_type,
  ADD COLUMN geographic_unit_id VARCHAR(40) NULL AFTER duty_station,
  ADD CONSTRAINT ck_org_section_class CHECK (section_class IS NULL OR (unit_type = 'SECTION' AND section_class IN ('FUNCTIONAL','OPERATIONAL'))),
  ADD CONSTRAINT fk_org_geographic FOREIGN KEY (geographic_unit_id) REFERENCES org_units(id);

CREATE TABLE technical_posts (
  id                   VARCHAR(40)  NOT NULL PRIMARY KEY,
  title                VARCHAR(160) NOT NULL,
  org_unit_id          VARCHAR(40)  NOT NULL,
  level                VARCHAR(12)  NOT NULL CHECK (level IN ('HQ','DIVISION','FORMATION','DISTRICT','STATION')),
  reports_to_post_id   VARCHAR(40)  NULL,
  reports_to_office_id VARCHAR(40)  NULL,
  confirmation         VARCHAR(24)  NOT NULL DEFAULT 'PENDING_CONFIRMATION' CHECK (confirmation IN ('CONFIRMED','PENDING_CONFIRMATION')),
  status               VARCHAR(12)  NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
  created_at           CHAR(24)     NOT NULL,
  CONSTRAINT ck_tp_one_superior CHECK ((reports_to_post_id IS NULL) <> (reports_to_office_id IS NULL)),
  CONSTRAINT fk_tp_unit FOREIGN KEY (org_unit_id) REFERENCES org_units(id),
  CONSTRAINT fk_tp_post FOREIGN KEY (reports_to_post_id) REFERENCES technical_posts(id),
  CONSTRAINT fk_tp_office FOREIGN KEY (reports_to_office_id) REFERENCES command_positions(id),
  INDEX ix_tp_unit (org_unit_id)
) ENGINE=InnoDB;

CREATE TABLE technical_post_holders (
  id              VARCHAR(40) NOT NULL PRIMARY KEY,
  post_id         VARCHAR(40) NOT NULL,
  user_id         VARCHAR(40) NOT NULL,
  valid_from      CHAR(24)    NOT NULL,
  valid_to        CHAR(24)    NULL,
  authorising_ref VARCHAR(60) NOT NULL,
  created_by      VARCHAR(40) NULL,
  created_at      CHAR(24)    NOT NULL,
  ended_at        CHAR(24)    NULL,
  ended_by        VARCHAR(40) NULL,
  end_reason      VARCHAR(200) NULL,
  CONSTRAINT fk_tph_post FOREIGN KEY (post_id) REFERENCES technical_posts(id),
  CONSTRAINT fk_tph_user FOREIGN KEY (user_id) REFERENCES users(id),
  INDEX ix_tph_user (user_id, ended_at),
  INDEX ix_tph_post (post_id, ended_at)
) ENGINE=InnoDB;
