# Troubleshooting guide

Problems met in development and beta operation of ZPS-OMS, with their cause and fix.

| Symptom | Cause | Fix |
|---|---|---|
| `ERROR 2002/2003: Can't connect to MySQL server` | XAMPP MariaDB is not running | Start MySQL from the XAMPP control panel (or `C:\xampp\mysql\bin\mysqld.exe --defaults-file=C:\xampp\mysql\bin\my.ini --standalone`) and confirm the port in `.env.local` |
| Start-up fails: `Migration NNN was modified after being applied` | An applied migration file was edited | Restore the file from git and put the change in a new migration (line-ending-only changes are accepted) |
| Every page redirects to `/app/profile?reason=change-password` | The account still has its temporary password (first sign-in rule) | Change the password; scripts that need real pages (route audit, probes) run against the seeded test database instead |
| The beta database does not receive new seed data | After the beta reset (`beta.environment.reset_at` in `app_settings`) synthetic seed steps never run again (DEC-100) | Expected. Structural changes reach it through migrations only |
| Sign-in: "The service number or password is not correct" | Sign-in is by Service Number (DEC-096), not username; or the account was deleted (DEC-106) | Use the officer's Service Number; the platform owner uses the owner identifier |
| Sign-in: "temporarily locked" | Repeated failed attempts (lockout) | Wait, or an account administrator in scope unlocks it |
| A record link shows "not found" | The record is outside your organisational scope (existence is not disclosed) or does not exist | Expected behaviour; switch role context from the account menu if you hold several |
| Browser tests time out or fail intermittently | Development-mode compilation on a slow workstation; the full suite can take over an hour | Rerun the failing spec alone (`npx playwright test e2e/<spec>`); compare with the production build |
| `net::ERR_ABORTED` in a browser test after a form action | The test navigated while the action's client navigation was still in progress | Wait for `networkidle` before the next `page.goto` |
| Email or SMS not received | External channels disabled (default), provider not configured, or the officer has no email/phone on the personnel record | Platform → Notifications: check channel status, delivery log and the error recorded per delivery; correct the contact details through personnel administration |
| SMS delivery stays "Provider accepted" | Beem reports delivery only by polling, at least 5 minutes after sending; Africa's Talking sends a callback only if the callback URL is configured in its dashboard | Wait for the delivery-status job; configure the callback URL shown on the configuration page |
| Whole-file diffs after an edit | The file's CRLF line endings were converted to LF | Restore the original line endings before committing |
| `npm run beta:verify` reports roles without an account | Accounts were deleted (DEC-106) and not yet re-provisioned | Expected until new beta accounts are provisioned |
