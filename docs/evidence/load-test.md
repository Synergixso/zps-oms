# Load and page-weight baseline (NFR-002, NFR-003)

Generated 2026-11-29T08:04:06.227Z against `http://localhost:3300` · 31 signed-in accounts (one per role) · 300 requests per level · host: 4 logical CPUs, 8 GiB RAM, win32 · database: local synthetic. Synthetic data only.

Request mix per 14 requests: dashboard ×4, tasks ×2, notifications, requests register, personnel register, Help, home, sign-in, health (live), health (readiness).

| Concurrent users | Group | Requests | Server errors | p50 ms | p95 ms | p99 ms | Max ms | Throughput (req/s) |
|--:|---|--:|--:|--:|--:|--:|--:|--:|
| 1 | app | 212 | 0 | 52 | 165 | 177 | 208 | 13.7 |
| 1 | public | 44 | 0 | 17 | 28 | 61 | 61 | 2.8 |
| 1 | health | 44 | 0 | 7 | 17 | 24 | 24 | 2.8 |
| 10 | app | 212 | 0 | 456 | 962 | 1091 | 1093 | 17.6 |
| 10 | public | 44 | 0 | 141 | 208 | 280 | 280 | 3.7 |
| 10 | health | 44 | 0 | 52 | 111 | 263 | 263 | 3.7 |
| 25 | app | 212 | 0 | 931 | 2380 | 2625 | 2748 | 19.9 |
| 25 | public | 44 | 0 | 136 | 283 | 284 | 284 | 4.1 |
| 25 | health | 44 | 0 | 96 | 254 | 276 | 276 | 4.1 |

## Page weight (HTML document, as role 03)

| Page | Status | Uncompressed KB | Gzip KB |
|---|--:|--:|--:|
| `/api/health?probe=live` | 200 | 0.1 | 0.1 |
| `/api/health` | 200 | 0.2 | 0.2 |
| `/` | 200 | 62.1 | 9.0 |
| `/login` | 200 | 46.6 | 7.7 |
| `/app` | 200 | 259.2 | 27.7 |
| `/app/tasks` | 200 | 96.0 | 13.3 |
| `/app/notifications` | 200 | 171.9 | 19.1 |
| `/app/requests` | 200 | 64.3 | 11.0 |
| `/app/personnel` | 200 | 145.6 | 17.7 |
| `/app/help` | 200 | 86.1 | 14.2 |

Scripts, styles and images are cached by the browser after the first visit (immutable, hashed file names) and are not included above.

## Budgets (provisional, development)

No server errors at any level; at 10 concurrent users p95 ≤ 1500 ms for back-office pages and ≤ 500 ms for the health probe. Production targets must be set from the Service's load model on the target infrastructure (NFR-002).

**Result: PASS**
