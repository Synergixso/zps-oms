/**
 * The ZPS-OMS module catalogue (Master Execution Prompt modules 1–17). Single source for every module list and count:
 * the role dashboards and the Superadmin Command Centre derive their totals from this array, never from a literal.
 * Availability here is technical availability; whether a user may open a module is decided by `any` and, on the
 * server, by the module's own domain checks.
 */
import type { Permission } from "@/server/domain/catalogue";
import type { IconName } from "./nav";

export interface ModuleDef {
  no: number;
  name: string;
  description: string;
  icon: IconName;
  href: string;
  /** Opens for holders of ANY of these permissions (empty: every signed-in account). */
  any: Permission[];
  /** A module that is catalogued but not built is never shown as active. */
  planned?: boolean;
}

export const MODULES: ModuleDef[] = [
  { no: 1, name: "Organisation & Multi-Tenant Management", description: "Effective-dated organisation tree, tenants and structure changes", icon: "bank", href: "/app/org", any: ["org.view"] },
  { no: 2, name: "User, Roles & Access Management", description: "Accounts, role grants, delegations, access reviews", icon: "users", href: "/app/admin/users", any: ["user.view"] },
  { no: 3, name: "Personnel Registry & Records", description: "Canonical officer records, postings and history", icon: "userCircle", href: "/app/personnel", any: ["personnel.view"] },
  { no: 4, name: "Manpower Requests & Contributions", description: "Requests for officers and unit contributions", icon: "fileEdit", href: "/app/manpower", any: ["manpower.view"] },
  { no: 5, name: "Roster Builder & Lists", description: "Versioned rosters, print and export", icon: "list", href: "/app/rosters", any: ["roster.view"] },
  { no: 6, name: "Operational Areas", description: "Administrative duty areas (never locations)", icon: "pin", href: "/app/areas", any: ["area.view"] },
  { no: 7, name: "Field Assignment & Disposition", description: "Administrative duty-area assignments and disposition", icon: "layers", href: "/app/assignments", any: ["assignment.view"] },
  { no: 8, name: "Transfers, Tenure & Renewal", description: "Transfers, tenure tracking and renewals", icon: "arrow", href: "/app/transfers", any: ["assignment.view"] },
  { no: 9, name: "Approval & Workflow Engine", description: "Configurable decision chains and queues", icon: "flow", href: "/app/approvals", any: ["manpower.view", "assignment.view", "request.view", "workflow.view"] },
  { no: 10, name: "Fleet & Transport Administration", description: "Vehicles and maintenance requests", icon: "truck", href: "/app/fleet", any: ["fleet.view"] },
  { no: 11, name: "General Asset Accountability", description: "Assets, custody and reconciliation", icon: "box", href: "/app/assets", any: ["asset.view"] },
  { no: 12, name: "Dashboards & Reporting", description: "Management reports, exports and schedules", icon: "chart", href: "/app/reports", any: ["report.view"] },
  { no: 13, name: "Notifications & Tasks", description: "In-application notices, email and SMS, tasks", icon: "bell", href: "/app/notifications", any: [] },
  { no: 14, name: "Audit & Compliance", description: "Hash-chained audit register and exports", icon: "shieldCheck", href: "/app/audit", any: ["audit.view"] },
  { no: 15, name: "Platform Administration", description: "Health, jobs, backups, configuration", icon: "server", href: "/app/platform", any: ["platform.view"] },
  { no: 16, name: "Administrative Scheduling", description: "Administrative calendar and meetings", icon: "calendar", href: "/app/calendar", any: ["schedule.view"] },
  { no: 17, name: "Correspondence Management", description: "Registered correspondence and documents", icon: "mail", href: "/app/correspondence", any: ["correspondence.view", "correspondence.register"] },
];
