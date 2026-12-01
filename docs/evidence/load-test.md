# Load and page-weight baseline (NFR-002, NFR-003)

Generated 2026-12-01T02:39:28.367Z against `http://localhost:3300` · 31 signed-in accounts (one per role) · 300 requests per level · host: 4 logical CPUs, 8 GiB RAM, win32 · database: local synthetic. Synthetic data only.

Request mix per 14 requests: dashboard ×4, tasks ×2, notifications, requests register, personnel register, Help, home, sign-in, health (live), health (readiness).

| Concurrent users | Group | Requests | Server errors | p50 ms | p95 ms | p99 ms | Max ms | Throughput (req/s) |
|--:|---|--:|--:|--:|--:|--:|--:|--:|
| 1 | app | 212 | 0 | 44 | 121 | 163 | 204 | 16.5 |
| 1 | public | 44 | 0 | 17 | 23 | 28 | 28 | 3.4 |
| 1 | health | 44 | 0 | 6 | 10 | 15 | 15 | 3.4 |
| 10 | app | 212 | 0 | 417 | 903 | 1122 | 1361 | 18.1 |
| 10 | public | 44 | 0 | 127 | 154 | 246 | 246 | 3.8 |
| 10 | health | 44 | 0 | 57 | 118 | 213 | 213 | 3.8 |
| 25 | app | 212 | 0 | 950 | 2513 | 2743 | 2783 | 19.6 |
| 25 | public | 44 | 0 | 141 | 243 | 244 | 244 | 4.1 |
| 25 | health | 44 | 0 | 104 | 210 | 237 | 237 | 4.1 |

## Page weight (HTML document, as role 03)

| Page | Status | Uncompressed KB | Gzip KB |
|---|--:|--:|--:|
| `/api/health?probe=live` | 200 | 0.1 | 0.1 |
| `/api/health` | 200 | 0.2 | 0.2 |
| `/` | 200 | 62.1 | 9.0 |
| `/login` | 200 | 47.2 | 7.8 |
| `/app` | 200 | 256.1 | 27.0 |
| `/app/tasks` | 200 | 56.8 | 9.8 |
| `/app/notifications` | 200 | 174.5 | 19.2 |
| `/app/requests` | 200 | 66.7 | 11.7 |
| `/app/personnel` | 200 | 155.1 | 19.1 |
| `/app/help` | 200 | 88.4 | 14.5 |

Scripts, styles and images are cached by the browser after the first visit (immutable, hashed file names) and are not included above.

## Budgets (provisional, development)

No server errors at any level; at 10 concurrent users p95 ≤ 1500 ms for back-office pages and ≤ 500 ms for the health probe. Production targets must be set from the Service's load model on the target infrastructure (NFR-002).

**Result: PASS**
