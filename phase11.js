import bcrypt from "bcryptjs";

export const ROLES = {
  ADMIN: {
    label: "Administrator",
    description: "Full system administration and warehouse access",
    permissions: ["*"]
  },
  SUPERVISOR: {
    label: "Warehouse Supervisor",
    description: "Warehouse operations, monitoring and team supervision",
    permissions: [
      "dashboard.read",
      "inventory.read",
      "inventory.write",
      "inbound.read",
      "inbound.write",
      "outbound.read",
      "outbound.write",
      "picking.read",
      "picking.write",
      "packing.read",
      "packing.write",
      "shipping.read",
      "shipping.write",
      "returns.read",
      "returns.write",
      "analytics.read",
      "operations.read",
      "exceptions.read",
      "exceptions.write",
      "notifications.read",
      "notifications.write",
      "users.read"
    ]
  },
  OPERATOR: {
    label: "Warehouse Operator",
    description: "Day-to-day warehouse execution",
    permissions: [
      "dashboard.read",
      "inventory.read",
      "inbound.read",
      "outbound.read",
      "picking.read",
      "picking.write",
      "packing.read",
      "packing.write",
      "shipping.read",
      "returns.read",
      "exceptions.read",
      "notifications.read"
    ]
  },
  VIEWER: {
    label: "Read-only User",
    description: "View dashboards and warehouse information",
    permissions: [
      "dashboard.read",
      "inventory.read",
      "inbound.read",
      "outbound.read",
      "picking.read",
      "packing.read",
      "shipping.read",
      "returns.read",
      "analytics.read",
      "operations.read",
      "exceptions.read",
      "notifications.read"
    ]
  }
};

function actorFromDatabase(db, req) {
  return db.prepare(`
    SELECT id, name, email, role, active
    FROM users
    WHERE id = ?
  `).get(req.user.id);
}

function requireAdmin(db, req, res) {
  const actor = actorFromDatabase(db, req);

  if (!actor || actor.active !== 1) {
    res.status(401).json({ message: "Active user account required" });
    return null;
  }

  if (actor.role !== "ADMIN") {
    res.status(403).json({
      message: "Administrator permission required"
    });
    return null;
  }

  return actor;
}

function validRole(role) {
  return Object.prototype.hasOwnProperty.call(ROLES, role);
}

function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function registerPhase11Routes(app, db) {
  // ---------- Role definitions ----------
  app.get("/api/access/roles", (_req, res) => {
    res.json(
      Object.entries(ROLES).map(([code, details]) => ({
        code,
        ...details
      }))
    );
  });

  // ---------- Current user's permissions ----------
  app.get("/api/access/me", (req, res) => {
    const actor = actorFromDatabase(db, req);

    if (!actor || actor.active !== 1) {
      return res.status(401).json({
        message: "Active user account required"
      });
    }

    const role = ROLES[actor.role];

    if (!role) {
      return res.status(403).json({
        message: "User role is not recognised"
      });
    }

    res.json({
      user_id: actor.id,
      name: actor.name,
      email: actor.email,
      role: actor.role,
      permissions: role.permissions
    });
  });

  // ---------- Create user ----------
  app.post("/api/users", (req, res) => {
    const actor = requireAdmin(db, req, res);
    if (!actor) return;

    const name = String(req.body.name || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    const role = String(req.body.role || "OPERATOR").trim().toUpperCase();

    if (name.length < 2 || name.length > 100) {
      return res.status(400).json({
        message: "Name must contain between 2 and 100 characters"
      });
    }

    if (!validEmail(email)) {
      return res.status(400).json({ message: "Valid email is required" });
    }

    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({
        message: "Password must contain between 8 and 128 characters"
      });
    }

    if (!validRole(role)) {
      return res.status(400).json({ message: "Invalid user role" });
    }

    if (db.prepare("SELECT id FROM users WHERE email = ?").get(email)) {
      return res.status(409).json({
        message: "A user with this email already exists"
      });
    }

    const passwordHash = bcrypt.hashSync(password, 12);

    const result = db.prepare(`
      INSERT INTO users (name, email, password_hash, role, active)
      VALUES (?, ?, ?, ?, 1)
    `).run(name, email, passwordHash, role);

    const user = db.prepare(`
      SELECT id, name, email, role, active, created_at
      FROM users
      WHERE id = ?
    `).get(result.lastInsertRowid);

    db.prepare(`
      INSERT INTO activity_logs
        (user_id, module, action, reference, details)
      VALUES (?, 'USER_MANAGEMENT', 'USER_CREATED', ?, ?)
    `).run(actor.id, email, `Created ${role} user`);

    res.status(201).json({
      message: "User created successfully",
      user
    });
  });

  // ---------- Update user details and role ----------
  app.put("/api/users/:id", (req, res) => {
    const actor = requireAdmin(db, req, res);
    if (!actor) return;

    const userId = Number(req.params.id);
    const name = String(req.body.name || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const role = String(req.body.role || "").trim().toUpperCase();

    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({ message: "Invalid user ID" });
    }

    const target = db.prepare(
      "SELECT id, role, active FROM users WHERE id = ?"
    ).get(userId);

    if (!target) {
      return res.status(404).json({ message: "User not found" });
    }

    if (name.length < 2 || name.length > 100 || !validEmail(email)) {
      return res.status(400).json({
        message: "Valid name and email are required"
      });
    }

    if (!validRole(role)) {
      return res.status(400).json({ message: "Invalid user role" });
    }

    const duplicate = db.prepare(
      "SELECT id FROM users WHERE email = ? AND id != ?"
    ).get(email, userId);

    if (duplicate) {
      return res.status(409).json({
        message: "Email address is already in use"
      });
    }

    if (
      target.role === "ADMIN" &&
      role !== "ADMIN" &&
      target.active === 1
    ) {
      const activeAdmins = db.prepare(
        "SELECT COUNT(*) AS count FROM users WHERE role = 'ADMIN' AND active = 1"
      ).get().count;

      if (activeAdmins <= 1) {
        return res.status(409).json({
          message: "The last active administrator cannot be demoted"
        });
      }
    }

    db.prepare(`
      UPDATE users
      SET name = ?, email = ?, role = ?
      WHERE id = ?
    `).run(name, email, role, userId);

    db.prepare(`
      INSERT INTO activity_logs
        (user_id, module, action, reference, details)
      VALUES (?, 'USER_MANAGEMENT', 'USER_UPDATED', ?, ?)
    `).run(actor.id, email, `Updated user details and role to ${role}`);

    const user = db.prepare(`
      SELECT id, name, email, role, active, created_at
      FROM users
      WHERE id = ?
    `).get(userId);

    res.json({
      message: "User updated successfully",
      user
    });
  });

  // ---------- Activate or deactivate user ----------
  app.patch("/api/users/:id/status", (req, res) => {
    const actor = requireAdmin(db, req, res);
    if (!actor) return;

    const userId = Number(req.params.id);
    const active = req.body.active;

    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({ message: "Invalid user ID" });
    }

    if (active !== 0 && active !== 1 && active !== true && active !== false) {
      return res.status(400).json({
        message: "active must be true, false, 1 or 0"
      });
    }

    const target = db.prepare(
      "SELECT id, role, active FROM users WHERE id = ?"
    ).get(userId);

    if (!target) {
      return res.status(404).json({ message: "User not found" });
    }

    const nextActive = active === true || active === 1 ? 1 : 0;

    if (userId === actor.id && nextActive === 0) {
      return res.status(409).json({
        message: "You cannot deactivate your own account"
      });
    }

    if (
      target.role === "ADMIN" &&
      target.active === 1 &&
      nextActive === 0
    ) {
      const activeAdmins = db.prepare(
        "SELECT COUNT(*) AS count FROM users WHERE role = 'ADMIN' AND active = 1"
      ).get().count;

      if (activeAdmins <= 1) {
        return res.status(409).json({
          message: "The last active administrator cannot be deactivated"
        });
      }
    }

    db.prepare(
      "UPDATE users SET active = ? WHERE id = ?"
    ).run(nextActive, userId);

    db.prepare(`
      INSERT INTO activity_logs
        (user_id, module, action, reference, details)
      VALUES (?, 'USER_MANAGEMENT', 'USER_STATUS_CHANGED', ?, ?)
    `).run(
      actor.id,
      String(userId),
      nextActive ? "User activated" : "User deactivated"
    );

    res.json({
      message: nextActive
        ? "User activated successfully"
        : "User deactivated successfully",
      user_id: userId,
      active: nextActive
    });
  });

  // ---------- Administrator password reset ----------
  app.post("/api/users/:id/reset-password", (req, res) => {
    const actor = requireAdmin(db, req, res);
    if (!actor) return;

    const userId = Number(req.params.id);
    const password = String(req.body.password || "");

    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({ message: "Invalid user ID" });
    }

    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({
        message: "Password must contain between 8 and 128 characters"
      });
    }

    const target = db.prepare(
      "SELECT id, email FROM users WHERE id = ?"
    ).get(userId);

    if (!target) {
      return res.status(404).json({ message: "User not found" });
    }

    const passwordHash = bcrypt.hashSync(password, 12);

    db.prepare(
      "UPDATE users SET password_hash = ? WHERE id = ?"
    ).run(passwordHash, userId);

    db.prepare(`
      INSERT INTO activity_logs
        (user_id, module, action, reference, details)
      VALUES (?, 'USER_MANAGEMENT', 'PASSWORD_RESET', ?, ?)
    `).run(actor.id, target.email, "Administrator reset user password");

    res.json({ message: "Password reset successfully" });
  });

  console.log("Phase 11 user and access management routes registered successfully");
}
