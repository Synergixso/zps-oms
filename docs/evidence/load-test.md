# Load and page-weight baseline (NFR-002, NFR-003)

Generated 2026-11-29T22:25:52.033Z against `http://localhost:3300` · 31 signed-in accounts (one per role) · 300 requests per level · host: 4 logical CPUs, 8 GiB RAM, win32 · database: local synthetic. Synthetic data only.

Request mix per 14 requests: dashboard ×4, tasks ×2, notifications, requests register, personnel register, Help, home, sign-in, health (live), health (readiness).

| Concurrent users | Group | Requests | Server errors | p50 ms | p95 ms | p99 ms | Max ms | Throughput (req/s) |
|--:|---|--:|--:|--:|--:|--:|--:|--:|
| 1 | app | 212 | 0 | 75 | 234 | 331 | 454 | 9.4 |
| 1 | public | 44 | 0 | 24 | 57 | 60 | 60 | 1.9 |
| 1 | health | 44 | 0 | 8 | 26 | 27 | 27 | 1.9 |
| 10 | app | 212 | 0 | 601 | 1257 | 1412 | 1519 | 13.4 |
| 10 | public | 44 | 0 | 175 | 254 | 256 | 256 | 2.8 |
| 10 | health | 44 | 0 | 76 | 142 | 223 | 223 | 2.8 |
| 25 | app | 212 | 0 | 1576 | 4394 | 5679 | 5865 | 11.5 |
| 25 | public | 44 | 0 | 201 | 414 | 553 | 553 | 2.4 |
| 25 | health | 44 | 0 | 115 | 355 | 485 | 485 | 2.4 |

## Page weight (HTML document, as role 03)

| Page | Status | Uncompressed KB | Gzip KB |
|---|--:|--:|--:|
| `/api/health?probe=live` | 200 | 0.1 | 0.1 |
| `/api/health` | 200 | 0.2 | 0.2 |
| `/` | 200 | 62.1 | 9.0 |
| `/login` | 200 | 46.6 | 7.7 |
| `/app` | 200 | 256.1 | 27.0 |
| `/app/tasks` | 200 | 56.8 | 9.8 |
| `/app/notifications` | 200 | 174.5 | 18.7 |
| `/app/requests` | 200 | 66.7 | 11.7 |
| `/app/personnel` | 200 | 148.5 | 18.0 |
| `/app/help` | 200 | 88.4 | 14.5 |

Scripts, styles and images are cached by the browser after the first visit (immutable, hashed file names) and are not included above.

## Budgets (provisional, development)

No server errors at any level; at 10 concurrent users p95 ≤ 1500 ms for back-office pages and ≤ 500 ms for the health probe. Production targets must be set from the Service's load model on the target infrastructure (NFR-002).

**Result: PASS**
