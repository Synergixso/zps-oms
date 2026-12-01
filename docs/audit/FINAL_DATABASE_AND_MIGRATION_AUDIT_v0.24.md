# Final database and migration audit (v0.24)

Run on 1 Dec 2026 on XAMPP MariaDB 10.4.32, against synthetic databases only (`zps_oms_*`). Every figure below comes
from a command run on that date.

## 1. Schema

| Measure | Value |
|---|---|
| Migrations | 32 (`db/migrations/001`–`032`) |
| **Migrations changed or added in v0.24** | **0**: v0.24 needed no schema change (`git diff bf56f4b -- db/migrations` is empty) |
| Tables | 131, all InnoDB with `utf8mb4_unicode_ci` |
| Foreign keys | 291 |
| Indexes (distinct, including primary keys) | 514 |
| Triggers | 2: the audit-table guards that block UPDATE and DELETE |
| Session SQL mode | `STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_ZERO_IN_DATE,NO_ZERO_DATE,NO_ENGINE_SUBSTITUTION`, set by the application on every connection. The server default is not strict, so the application does not rely on it |
| Time handling | Connection time zone UTC (`timezone: "Z"`). Lusaka dates are computed by the application |

## 2. Migration safety controls

- **Order and checksums.** Migrations are applied in order inside `schema_migrations`, which records the version,
  name, SHA-256 checksum and time.
- **Edited files are refused.** The runner refuses to start if an applied migration file has been edited (checksum
  drift). Line-ending variants of the same content are accepted.
- **Seed steps run once.** Seed steps are recorded in `seed_steps`.
- **Reference data sync.** The official structure (36 Police Districts) is an idempotent reference sync that runs at
  every bootstrap.
- **Destructive helpers.** `recreateDatabase` and `scripts/verify-migrations.mts` refuse any database whose name does
  not start with `zps_oms_`.

## 3. Fresh installation and idempotency

`scripts/verify-migrations.mts` on the empty database `zps_oms_migcert`:

| Check | Result |
|---|---|
| Migrations applied | 32 |
| Seed steps | 14 |
| Rows in `schema_migrations` | 32 |
| **Second bootstrap: migrations applied** | **0** |
| **Second bootstrap: seed steps** | **0** |
| Organisation units checked | 95, **0 not rooted** at Service Headquarters |
| Officer accounts checked | 74, **0 without a rooted membership** |
| Duration | 30.6 s |
| Exit code | 0 |

An earlier fresh install on `zps_oms_release` gave the same counts: 32 migrations and 14 seed steps in 26 s, and a
re-run applied nothing. The same script now runs in CI on every push (D-07).

## 4. Upgrade path

- **The upgraded database matches a fresh install.** The development database `zps_oms_dev` has been upgraded
  migration by migration since v0.1. Its schema was compared with the fresh install (`mysqldump --no-data`, with
  AUTO_INCREMENT values removed): **identical**, 2,547 definition lines, no difference. Upgrading through every
  release therefore yields the same schema as installing v0.24 directly.
- **Development database integrity:**
  - 95 units, 0 not rooted;
  - 34 accounts, 0 without a rooted membership;
  - audit chain 50,582 events, 0 content and 0 link mismatches.
- **Upgrading from v0.23.0 to v0.24.0 needs no migration.** Bootstrap re-runs the reference sync; there is nothing
  else to apply.

## 5. Backup and restore drill

**Procedure.** Run on the idle synthetic database `zps_oms_migcert`, restored into `zps_oms_restore`:

1. `mysqldump --single-transaction --routines --triggers --hex-blob --default-character-set=utf8mb4`.
2. Compute the SHA-256 of the dump.
3. Re-verify the checksum before the restore.
4. Restore into a newly created database.
5. Compare the schema and the row count of every table, and verify the audit chain.

**Results:**

| Check | Result |
|---|---|
| Dump | Exit 0, 1,177,527 bytes |
| SHA-256 | `7e4d00f3…96d6cf`, re-verified before the restore |
| Restore | Exit 0 |
| Schema, source vs restored | **Identical** |
| Row counts, all 131 tables (5,096 rows) | **Identical** |
| Audit chain on the restored copy | 319 events, **0 content and 0 link mismatches** |
| Duration | 32 s |

**First attempt.** A first drill against `zps_oms_release` also restored cleanly. Its `audit_events` count differed
from the live source because the production server was still writing audit events during the probes and load test:
the dump is a point-in-time snapshot. That is why the drill was repeated on an idle database. Its restored audit
chain verified with 0 mismatches.

**In the application.** The platform's own backup job (`backup_runs`, SHA-256, size) and periodic restore drills
(`backup_restore_checks`: schema version and audit chain) remain in place, as covered by the platform tests.

## 6. Findings

| Finding | Severity | Status |
|---|---|---|
| Migration certification was not automated | MEDIUM | FIXED: CI step "Migration certification" (D-07) |
| Production MariaDB or MySQL version not yet chosen | EXTERNAL | Any engine other than MariaDB 10.4 must pass `scripts/verify-migrations.mts` and the full suite before go-live (deployment guide) |
| Database TLS not warned about | MEDIUM | FIXED: `check:config` WARN `DATABASE_TLS` (D-03) |
| Least-privilege database accounts | EXTERNAL | `db/admin/create_app_user.sql` is ready; it needs the target infrastructure (#11) |
| Off-host, encrypted backups and retention schedule | EXTERNAL | Infrastructure and an approved records schedule (#11, NFR-013) |

**No data was dropped or rewritten** outside the throw-away `zps_oms_migcert`, `zps_oms_restore` and
`zps_oms_release` drill databases. The development database was only read.
