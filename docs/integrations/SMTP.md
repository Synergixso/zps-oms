# SMTP email

Code: `src/server/integrations/email.ts` (nodemailer 10.3.1, MIT-0, exact version pinned).

| Setting (platform page) | Purpose |
|---|---|
| SMTP host, port | Server address (port 587 for STARTTLS, 465 for SSL) |
| Connection security | `STARTTLS`: an upgrade is required, so the connection fails if the server cannot upgrade. `SSL`: implicit TLS. `NONE`: plain text, for a local test server only and refused in production. Certificates are always verified |
| Sender address, display name, reply-to | Message headers |
| Timeout | Connection, greeting and socket timeout |
| `ZPS_SMTP_USERNAME`, `ZPS_SMTP_PASSWORD` | Authentication: environment only, never stored or displayed |

**Testing.** "Test connection" opens a connection and authenticates without sending. "Send test email" sends one fixed
test message to the address entered. Both are audited, and failures are reported without secrets.

**Error handling.** Authentication failures (EAUTH, 530, 534, 535) and recipient or envelope rejections (501, 550,
553) are permanent and not retried. Connection errors and timeouts are retried with back-off up to
`notify.max_attempts`.

**Local testing without a real mailbox.** Run a local SMTP capture tool on `localhost` and select security `NONE`, in
development only. Automated tests use a mocked transport and never open a connection.
