# Load and page-weight baseline (NFR-002, NFR-003)

Generated 2026-11-29T02:55:21.080Z against `http://localhost:3300` · 31 signed-in accounts (one per role) · 300 requests per level · host: 4 logical CPUs, 8 GiB RAM, win32 · database: local synthetic. Synthetic data only.

Request mix per 14 requests: dashboard ×4, tasks ×2, notifications, requests register, personnel register, Help, home, sign-in, health (live), health (readiness).

| Concurrent users | Group | Requests | Server errors | p50 ms | p95 ms | p99 ms | Max ms | Throughput (req/s) |
|--:|---|--:|--:|--:|--:|--:|--:|--:|
| 1 | app | 212 | 0 | 45 | 158 | 304 | 410 | 14.6 |
| 1 | public | 44 | 0 | 14 | 19 | 25 | 25 | 3.0 |
| 1 | health | 44 | 0 | 5 | 8 | 9 | 9 | 3.0 |
| 10 | app | 212 | 0 | 381 | 818 | 1117 | 1278 | 20.2 |
| 10 | public | 44 | 0 | 107 | 139 | 175 | 175 | 4.2 |
| 10 | health | 44 | 0 | 52 | 102 | 127 | 127 | 4.2 |
| 25 | app | 212 | 0 | 846 | 2356 | 2560 | 2643 | 21.1 |
| 25 | public | 44 | 0 | 137 | 210 | 211 | 211 | 4.4 |
| 25 | health | 44 | 0 | 89 | 196 | 226 | 226 | 4.4 |

## Page weight (HTML document, as role 03)

| Page | Status | Uncompressed KB | Gzip KB |
|---|--:|--:|--:|
| `/api/health?probe=live` | 200 | 0.1 | 0.1 |
| `/api/health` | 200 | 0.2 | 0.2 |
| `/` | 200 | 62.1 | 9.0 |
| `/login` | 200 | 46.6 | 7.7 |
| `/app` | 200 | 258.0 | 27.5 |
| `/app/tasks` | 200 | 98.4 | 13.3 |
| `/app/notifications` | 200 | 172.2 | 19.1 |
| `/app/requests` | 200 | 64.3 | 11.0 |
| `/app/personnel` | 200 | 145.4 | 17.6 |
| `/app/help` | 200 | 86.1 | 14.2 |

Scripts, styles and images are cached by the browser after the first visit (immutable, hashed file names) and are not included above.

## Budgets (provisional, development)

No server errors at any level; at 10 concurrent users p95 ≤ 1500 ms for back-office pages and ≤ 500 ms for the health probe. Production targets must be set from the Service's load model on the target infrastructure (NFR-002).

**Result: PASS**
