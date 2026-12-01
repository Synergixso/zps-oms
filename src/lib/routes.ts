/**
 * Route folders under /app that have no page of their own (they only group pages or hold route handlers). The
 * breadcrumb shows them as plain text instead of links: a link would lead to a 404, and in a production build the
 * browser's background prefetch of such a link stays open and stalls the page (v0.24 audit, defect D-04).
 * tests/release-hardening.test.ts fails if this list and the route folders ever disagree.
 */
export const NO_PAGE_ROUTES: ReadonlySet<string> = new Set([
  "/app/admin",
  "/app/audit/export",
  "/app/communications",
  "/app/correspondence/files",
  "/app/liaison/records",
  "/app/personnel/export",
  "/app/reports/deliveries",
  "/app/training/sessions",
]);
