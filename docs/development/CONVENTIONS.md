# Development conventions and maintenance guide

How ZPS-OMS code is organised and how to extend it without reverse-engineering the application. These conventions
describe the code as it is; follow them for new work.

## 1. Layers and where code goes

| Layer | Folder | Responsibility | Never |
|---|---|---|---|
| Presentation | `src/app/(public)`, `src/app/app` | Server components render pages; `pageAllowed` hides pages a role cannot use | Decide authorisation alone; trust ids from the URL without a domain call |
| UI components | `src/components` | Reusable visual pieces (`ui.tsx`, forms, `Crest`) | Fetch data or hold business rules |
| Server actions | `src/server/actions` | Read `FormData`, call one domain function, `toState` errors, revalidate | Contain permission checks or SQL |
| Authentication | `src/server/auth` | Session → Actor; forced password change; page guards | Decide business permissions |
| Domain | `src/server/domain` | Business rules, **all authorisation**, audit, notifications | Import from `app/` or `components/` |
| Database access | `src/server/db` | Pool, transactions, migrations, seeds | Contain business decisions |
| Integration | `src/server/integrations` | Email and SMS provider adapters behind one interface | Be called directly by pages or actions |
| Jobs | `src/server/jobs` | Scheduled work through the job engine (run records, retries, named lock) | Approve anything |

## 2. Domain functions

- Signature: `async function verbNoun(db: DB, actor: Actor, ...args)`. The actor is always the second argument.
- Authorise first: `requirePermission` / `requireAuthority` / a guarded getter (`getX(db, actor, id)` throws
  NOT_FOUND outside scope). Out-of-scope reads must be indistinguishable from missing records.
- Validate input with a `zod` schema exported next to the function (`xSchema`).
- Change state inside `tx(db, async (db) => { ... })`; use optimistic concurrency (`version` column and
  `guarded(...)`) where two users can act on the same record.
- Every state change writes one `audit(...)` event (category `BUSINESS`, `IAM`, `CONFIG`, `SECURITY`, …) inside the
  same transaction, and raises notifications with `notify(...)` using a `dedupeKey`.
- Errors: throw `invalid` (bad input), `forbidden`, `notFound`, `conflict` from `core.ts`. Never return error strings.
- Free-text fields that could carry restricted content pass through `screen(...)` (command and field-command modules).

## 3. Naming

| Item | Convention | Example |
|---|---|---|
| Files | kebab-case | `field-command.ts`, `seed-training-placement.ts` |
| React components | PascalCase | `PrintButton` |
| Domain functions | camelCase verb first | `submitReport`, `acknowledgeReport` |
| Tables | snake_case plural | `status_reports`, `notification_deliveries` |
| Ids | `prefix_` + 20 hex chars (`newId("rpt")`) | `rpt_3f2a…` |
| References | `PREFIX-YYYY-NNNNNN` (`nextReference`) | `RPT-2026-000001` |
| Permissions | `module.action` | `roster.export`, `platform.configure` |
| Settings | `module.key` in `app_settings` | `notify.max_attempts` |

## 4. Recipes

### Add a database change
1. Create `db/migrations/NNN_short_name.sql` (next number). Never edit an applied migration: the checksum check stops
   start-up.
2. Make it safe on an empty database and in production (no synthetic rows; guard updates with `WHERE EXISTS`).
3. If newly built development databases need the same data, add an idempotent seed step in `src/server/db` and list it
   in `SEED_STEPS` (`bootstrap.ts`); update `tests/migrations.test.ts`.
4. Document the tables in `docs/DATA_DICTIONARY.md`.

### Add a permission or change a role
1. Edit `src/server/domain/catalogue.ts` (the role catalogue stays at 31 roles, DEC-072). Liaison roles 07, 19, 30, 31
   hold only `liaison.*` (DEC-073).
2. Run `npm run docs:permissions`; add a test in `tests/access-control.test.ts` or the module's test file.
3. Record the decision in `docs/DECISION_REGISTER.md`.

### Add a domain module
1. `src/server/domain/<module>.ts` with a file header (what, responsibilities, rules, limitations).
2. Tests in `tests/<module>.test.ts` (use `withDb` from `tests/helpers.ts`; each test file gets its own database).
3. Server actions in `src/server/actions/<module>.ts`; pages under `src/app/app/<module>`.
4. Navigation entry in `src/lib/nav.ts`; add the route to `scripts/route-audit.mjs`.

### Add a notification template or event
1. Add the template to `src/server/domain/notification-templates.ts` (subject, email text, SMS text, no sensitive
   content: the message points the recipient to the authenticated application).
2. Raise it inside the business transaction with `raise(db, { template, data, eventKey, userId | personnelId, link,
   category })` from `domain/notifications.ts`. The engine creates the in-application notice, one event and one email
   and one SMS delivery (recorded as not sent while a channel is disabled). See docs/integrations/NOTIFICATION_ENGINE.md.

### Add an SMS or email provider
1. Add a send function (and, if the provider offers one, a delivery-status function) in `src/server/integrations/sms.ts` (or a transport in `email.ts`), following the provider's
   official documentation (record the URLs in `docs/integrations/SMS_PROVIDERS.md`). Do not invent endpoints.
2. Add it to `SmsProviderCode`, `providerProblems` and `sendVia` (and to the configuration page's provider list); add unit tests with a mocked `fetch` (`setSmsFetch`) or transport (`setEmailTransportFactory`).

## 5. Testing

- `npx tsc --noEmit`, `npx eslint src tests scripts e2e`, `npm test` (needs XAMPP MySQL), `npm run test:e2e`, and with
  a server running `npm run audit:routes`.
- Tests use synthetic data only; time-dependent tests fix the clock with `setClock`.
- Never claim a test passed without running it; record results in `docs/evidence/` and the changelog.

## 6. Comments

Comments explain intent, business rules and non-obvious decisions (why), not what the next line does. Every
important module has a file header; security-sensitive code states the threat it addresses. Remove a comment when the
code it describes changes.

## 7. Line endings and editing

Most files use CRLF. Editors and scripts must preserve the existing line ending of a file (some `sed -i` builds
convert to LF; check `git diff --stat` for whole-file changes before committing).

## 8. Commits and branches

- Substantial work on a `dev/...` branch; `main` receives verified work only.
- Message: `vX.Y.Z Summary (DEC-NNN)` or `Phase N: summary`, body listing changes and the tests actually run.
- Never commit secrets, real personnel data, Service Numbers or passwords.
