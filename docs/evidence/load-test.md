# Load and page-weight baseline (NFR-002, NFR-003)

Generated 2026-11-28T21:19:59.097Z against `http://localhost:3300` · 31 signed-in accounts (one per role) · 300 requests per level · host: 4 logical CPUs, 8 GiB RAM, win32 · database: local synthetic. Synthetic data only.

Request mix per 14 requests: dashboard ×4, tasks ×2, notifications, requests register, personnel register, Help, home, sign-in, health (live), health (readiness).

| Concurrent users | Group | Requests | Server errors | p50 ms | p95 ms | p99 ms | Max ms | Throughput (req/s) |
|--:|---|--:|--:|--:|--:|--:|--:|--:|
| 1 | app | 212 | 0 | 57 | 221 | 396 | 804 | 11.4 |
| 1 | public | 44 | 0 | 16 | 21 | 26 | 26 | 2.4 |
| 1 | health | 44 | 0 | 6 | 9 | 14 | 14 | 2.4 |
| 10 | app | 212 | 0 | 443 | 970 | 1354 | 1545 | 17.2 |
| 10 | public | 44 | 0 | 120 | 192 | 304 | 304 | 3.6 |
| 10 | health | 44 | 0 | 61 | 104 | 184 | 184 | 3.6 |
| 25 | app | 212 | 0 | 994 | 2978 | 3776 | 3856 | 16.4 |
| 25 | public | 44 | 0 | 140 | 248 | 289 | 289 | 3.4 |
| 25 | health | 44 | 0 | 104 | 247 | 264 | 264 | 3.4 |

## Page weight (HTML document, as role 03)

| Page | Status | Uncompressed KB | Gzip KB |
|---|--:|--:|--:|
| `/api/health?probe=live` | 200 | 0.1 | 0.1 |
| `/api/health` | 200 | 0.2 | 0.2 |
| `/` | 200 | 62.1 | 9.0 |
| `/login` | 200 | 46.7 | 7.7 |
| `/app` | 200 | 258.0 | 27.5 |
| `/app/tasks` | 200 | 98.4 | 13.4 |
| `/app/notifications` | 200 | 172.2 | 19.1 |
| `/app/requests` | 200 | 64.3 | 11.0 |
| `/app/personnel` | 200 | 145.5 | 18.1 |
| `/app/help` | 200 | 86.1 | 13.3 |

Scripts, styles and images are cached by the browser after the first visit (immutable, hashed file names) and are not included above.

## Budgets (provisional, development)

No server errors at any level; at 10 concurrent users p95 ≤ 1500 ms for back-office pages and ≤ 500 ms for the health probe. Production targets must be set from the Service's load model on the target infrastructure (NFR-002).

**Result: PASS**
