/**
 * v0.24 release hardening: regression tests for the defects found by the final audit (docs/audit/FINAL_DEFECT_REGISTER_v0.24.md).
 * Synthetic data only.
 */
import { describe, expect, it } from "vitest";
import { one } from "@/server/db/connection";
import { coverage, exemptionsRecordedBy, recordExemption, revokeExemption } from "@/server/domain/daily-reports";
import { appointTechnical, endTechnical, technicalAppointments } from "@/server/domain/technical";
import { checkConfig } from "@/server/lib/config-check";
import { actor, withDb } from "./helpers";

describe("D-01: a DIR exemption can be listed and revoked by the office that recorded it", () => {
  it("the recording office sees its active exemptions and revokes one; another office cannot see or revoke them", () => withDb(async (db) => {
    const sgt = await actor(db, "u_mu_sgt");
    let c = await coverage(db, sgt, "pos_mu_sgt");
    const me = c.direct.find((x) => x.user_id === "u_mu_cst")!;
    await recordExemption(db, sgt, { positionId: "pos_mu_sgt", personnelId: me.personnel_id, dateFrom: c.date, dateTo: c.date, category: "LEAVE", explanation: "Approved annual leave (synthetic)." });
    const list = await exemptionsRecordedBy(db, sgt, "pos_mu_sgt");
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ category: "LEAVE", personnel_id: me.personnel_id });
    await expect(exemptionsRecordedBy(db, await actor(db, "u_mu_plt"), "pos_mu_sgt")).rejects.toThrow(/office/);
    await expect(revokeExemption(db, await actor(db, "u_mu_plt"), list[0].id)).rejects.toThrow(/office that recorded/);
    await revokeExemption(db, sgt, list[0].id);
    expect(await exemptionsRecordedBy(db, sgt, "pos_mu_sgt")).toEqual([]);
    c = await coverage(db, sgt, "pos_mu_sgt");
    expect(c.direct.find((x) => x.user_id === "u_mu_cst")!.state).toBe("OUTSTANDING");
    expect(await one(db, "SELECT id FROM audit_events WHERE action = 'dir.exemption.revoke' AND entity_id = ?", list[0].id)).toBeTruthy();
  }));
});

describe("D-02: technical appointments can be recorded and ended through the application", () => {
  it("only a national platform administrator sees the appointment register; ending an appointment keeps it as history", () => withDb(async (db) => {
    await expect(technicalAppointments(db, await actor(db, "u_cb_tech"))).rejects.toThrow(/not authorised/);
    await expect(technicalAppointments(db, await actor(db, "u_rom"))).rejects.toThrow(/not authorised/);
    const plat = await actor(db, "u_plat");
    const reg = await technicalAppointments(db, plat);
    expect(reg.posts.length).toBeGreaterThan(0);
    // Candidates hold technical roles only: no operational account is offered.
    expect(reg.candidates.every((c) => c.roles.every((r) => /TECH_ADMIN$|^SUPERADMIN$/.test(r)))).toBe(true);
    expect(reg.candidates.some((c) => c.userId === "u_mu_plt")).toBe(false);
    const post = reg.posts.find((p) => p.id === "tp_kit_sysadmin")!;
    for (const h of post.holders) await endTechnical(db, plat, h.holderId, "Synthetic test: vacate the post first.");
    const id = await appointTechnical(db, plat, { postId: "tp_kit_sysadmin", userId: "u_kit_tech", authorisingRef: "SYN-TECH-REF-1" });
    let after = await technicalAppointments(db, plat);
    expect(after.posts.find((p) => p.id === "tp_kit_sysadmin")!.holders.map((h) => h.holderId)).toContain(id);
    await expect(endTechnical(db, plat, id, "no")).rejects.toThrow(/reason/);
    await endTechnical(db, plat, id, "Synthetic test: appointment ended.");
    after = await technicalAppointments(db, plat);
    expect(after.posts.find((p) => p.id === "tp_kit_sysadmin")!.holders.map((h) => h.holderId)).not.toContain(id);
    expect(await one(db, "SELECT ended_at FROM technical_post_holders WHERE id = ? AND ended_at IS NOT NULL", id)).toBeTruthy();
  }));
});

describe("D-03: the production configuration check covers every requirement added since v0.19", () => {
  const warns = (env: Record<string, string>) => checkConfig(env).filter((f) => f.level === "WARN").map((f) => f.code);
  const prod = { ZPS_ENVIRONMENT: "production", NODE_ENV: "production", DATABASE_URL: "mysql://zps_app:s3cret@db.internal:3306/zps_oms" };
  it("warns when the Employee Number format, the secrets key or database TLS is missing", () => {
    expect(warns(prod)).toEqual(expect.arrayContaining(["FORMAT_employeeNumber", "SECRETS_KEY", "DATABASE_TLS"]));
  });
  it("is satisfied once they are configured; a local database needs no TLS", () => {
    const w = warns({ ...prod, DATABASE_URL: `${prod.DATABASE_URL}?ssl={"rejectUnauthorized":true}`, ZPS_FORMAT_EMPLOYEE_NUMBER: "EMP[0-9]{6}", ZPS_SECRETS_KEY: Buffer.alloc(32, 7).toString("base64") });
    expect(w).not.toContain("FORMAT_employeeNumber");
    expect(w).not.toContain("SECRETS_KEY");
    expect(w).not.toContain("DATABASE_TLS");
    expect(warns({ ...prod, DATABASE_URL: "mysql://zps_app:s3cret@127.0.0.1:3306/zps_oms" })).not.toContain("DATABASE_TLS");
  });
});

describe("D-04: breadcrumbs never link to a folder that has no page", () => {
  it("the list of page-less route folders matches the application's route folders exactly", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const { NO_PAGE_ROUTES } = await import("@/lib/routes");
    const root = path.join(process.cwd(), "src", "app");
    const missing: string[] = [];
    const walk = (dir: string, route: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!e.isDirectory()) continue;
        const seg = /^\(.*\)$/.test(e.name) ? "" : `/${e.name}`;
        const r = route + seg;
        const full = path.join(dir, e.name);
        if (seg && !/\[/.test(r) && !fs.existsSync(path.join(full, "page.tsx"))) missing.push(r);
        walk(full, r);
      }
    };
    walk(root, "");
    expect([...NO_PAGE_ROUTES].sort()).toEqual(missing.filter((r) => r.startsWith("/app")).sort());
  });
});

describe("D-11: content inside a sideways-scrolling region never widens the page", () => {
  it("every scroll container is a positioning context, so absolutely positioned content (screen-reader labels) stays inside it", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else if (e.name.endsWith(".tsx")) {
          for (const m of fs.readFileSync(full, "utf8").matchAll(/className="([^"]*\boverflow-(?:x-)?(?:auto|scroll)\b[^"]*)"/g)) {
            if (!/\b(relative|absolute|fixed|sticky)\b/.test(m[1])) offenders.push(`${path.relative(process.cwd(), full)}: ${m[1]}`);
          }
        }
      }
    };
    walk(path.join(process.cwd(), "src"));
    expect(offenders).toEqual([]);
  });
});
