# SMS providers

Smartfore Lending Bulk SMS is the first configured gateway: see [SMARTFORE_BULK_SMS.md](SMARTFORE_BULK_SMS.md). The adapters below are available as alternatives or as the fallback provider.

Code: `src/server/integrations/sms.ts`. Both adapters were written to the providers' official documentation, read on
29 Nov 2026. Nothing beyond these documents is assumed. Re-check the documents before going live, as providers change
their APIs.

## Beem Africa

Sources: https://docs.beem.africa/api-reference/send-sms.md, https://docs.beem.africa/openapi/sms.json,
https://docs.beem.africa/guides/sms/api-responses.md, https://docs.beem.africa/api-reference/get-delivery-reports.md

| Item | Value used |
|---|---|
| Send | `POST https://apisms.beem.africa/v1/send` |
| Authentication | HTTP Basic: API key as username, secret key as password (`ZPS_BEEM_API_KEY`, `ZPS_BEEM_SECRET_KEY`) |
| Body (JSON) | `source_addr` (sender ID, ≤ 11 characters, active on the account), `schedule_time: ""`, `encoding: 0`, `message`, `recipients: [{ recipient_id: 1, dest_addr }]`; `dest_addr` in international format without `+` |
| Success | HTTP 200, `successful: true`, `code: 100`; `request_id` stored as the provider reference |
| Not retried | Codes 101, 102, 104, 109–111, 113–116, 118–123 (e.g. 101 invalid number, 102 insufficient balance, 111 invalid sender ID, 120 invalid authentication) and HTTP 401 |
| Retried | Network errors, timeouts, code 103 and other server errors |
| Delivery status | Pull: `GET https://dlrapi.beem.africa/public/v1/delivery-reports?dest_addr=…&request_id=…` returning `[{ dest_addr, status, request_id }]`, `status` ∈ DELIVERED, PENDING, UNDELIVERED; queried at least 5 minutes after sending |

## Africa's Talking

Sources: https://developers.africastalking.com/docs/sms/sending/bulk, https://developers.africastalking.com/docs/sms/notifications

| Item | Value used |
|---|---|
| Send | `POST https://api.africastalking.com/version1/messaging/bulk` (the sandbox bulk endpoint is published as "coming soon" and is not used) |
| Headers | `apiKey: <ZPS_AT_API_KEY>`, `Accept: application/json`, `Content-Type: application/json` |
| Body (JSON) | `username` (setting `sms.at_username`), `message`, `senderId`, `phoneNumbers: ["+260…"]` |
| Success | Per recipient `statusCode` 100 (Processed), 101 (Sent) or 102 (Queued); `messageId` stored as the provider reference |
| Retried | `statusCode` 500, 501, 502 and network errors; all other codes (e.g. 402 invalid sender ID, 403 invalid phone number, 405 insufficient balance) are not retried |
| Delivery status | Push: form-encoded POST with `id`, `status`, `phoneNumber`, `networkCode`, `failureReason`, to the callback URL configured in the Africa's Talking dashboard (SMS → SMS Callback URLs → Delivery Reports). `Success` → delivered; `Failed`, `Rejected` (final per the documentation) and `Expired` (discarded by the telco) → not delivered; other statuses are interim |
| Callback security | No request signature is documented, so the callback URL contains `ZPS_SMS_CALLBACK_TOKEN` (≥ 32 random characters), compared in constant time |

**Coverage warning:** the network list on the delivery-report page includes no Zambian network. Confirm Zambian
coverage with Africa's Talking before choosing it.

## Cost

The adapters are free code. Sending SMS needs a funded provider account, which is the owner's decision (DEC-107); until
then the SMS channel stays disabled.
