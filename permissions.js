import { ROLES } from "./phase11.js";

function permissionForRequest(method, path) {
  const read = ["GET", "HEAD", "OPTIONS"].includes(method);
  const action = read ? "read" : "write";

  // Authenticated identity and role information
  if (["GET", "HEAD", "OPTIONS"].includes(method) && /^\/api\/(auth\/me|access\/roles|access\/me)$/.test(path)) {
    return "authenticated";
  }

  // User administration
  if (path === "/api/users" || /^\/api\/users\/\d+(\/.*)?$/.test(path)) {
    return read ? "users.read" : "users.write";
  }

  // Dashboard
  if (path === "/api/dashboard") return "dashboard.read";

  // Master data: only administrators may modify
  if (/^\/api\/(warehouses|skus|locations)(\/\d+)?$/.test(path)) {
    return read ? "inventory.read" : "masterdata.write";
  }

  // Inventory and inventory operations
  if (
    path === "/api/inventory" ||
    /^\/api\/inventory\/(adjust|transfers|reports)(\/.*)?$/.test(path) ||
    /^\/api\/inventory\/\d+\/transactions$/.test(path) ||
    /^\/api\/(replenishments|cycle-counts|stock-adjustments)(\/.*)?$/.test(path) ||
    /^\/api\/reports\/inventory-(summary|transactions)$/.test(path)
  ) {
    return `inventory.${action}`;
  }

  // Inbound and putaway
  if (
    /^\/api\/(asns|inbound-receipts|putaway)(\/.*)?$/.test(path) ||
    path === "/api/reports/inbound-summary"
  ) {
    return `inbound.${action}`;
  }

  // Picking execution
  if (
    /^\/api\/picking(\/.*)?$/.test(path) ||
    /^\/api\/waves(\/.*)?$/.test(path)
  ) {
    return `picking.${action}`;
  }

  // Packing
  if (
    /^\/api\/orders\/\d+\/(packing-summary|cartons)$/.test(path) ||
    /^\/api\/cartons(\/.*)?$/.test(path)
  ) {
    return `packing.${action}`;
  }

  // Shipment creation belongs to shipping, not order management
  if (/^\/api\/orders\/\d+\/shipments$/.test(path)) {
    return `shipping.${action}`;
  }

  // Shipping
  if (/^\/api\/(shipments)(\/.*)?$/.test(path)) {
    return `shipping.${action}`;
  }

  // Outbound orders and allocations
  if (
    /^\/api\/orders(\/.*)?$/.test(path) ||
    path === "/api/allocations"
  ) {
    return `outbound.${action}`;
  }

  // Returns
  if (
    /^\/api\/returns(\/.*)?$/.test(path) ||
    path === "/api/reports/returns-summary"
  ) {
    return `returns.${action}`;
  }

  // Analytics and operations
  if (/^\/api\/analytics(\/.*)?$/.test(path)) return "analytics.read";
  if (/^\/api\/operations(\/.*)?$/.test(path)) return "operations.read";

  // Audit trail
  if (/^\/api\/audit-trail(\/.*)?$/.test(path)) return "audit.read";

  // Scheduled jobs: administrator access only
  if (/^\/api\/jobs(\/.*)?$/.test(path)) {
    return `jobs.${action}`;
  }

  // Phase 15: Interface monitoring and management
  if (/^\/api\/interfaces(\/.*)?$/.test(path)) {
    return `interfaces.${action}`;
  }

  // Notifications
  if (/^\/api\/notifications(\/.*)?$/.test(path)) {
  return `notifications.${action}`;
  }

  // Exception management
  if (/^\/api\/exceptions(\/.*)?$/.test(path)) {
    return `exceptions.${action}`;
  }

  // Any unclassified protected endpoint is denied
  return null;
}

export function requirePermission() {
  return (req, res, next) => {
    const path = req.originalUrl.split("?")[0];
    const required = permissionForRequest(req.method, path);
    const role = ROLES[req.user?.role];

    if (!required || !role) {
      return res.status(403).json({
        message: "Access denied: endpoint has no permission mapping"
      });
    }

    if (required === "authenticated") return next();

    const permissions = role.permissions || [];
    const allowed =
      permissions.includes("*") ||
      permissions.includes(required);

    if (!allowed) {
      return res.status(403).json({
        message: "Permission denied",
        required_permission: required
      });
    }

    next();
  };
}
