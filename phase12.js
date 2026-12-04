
export function registerPhase12Routes(app, db) {

  // --------------------------------------------------
  // PHASE 12: AUDIT TRAIL & ACTIVITY LOGS
  // GET /api/audit-trail
  // --------------------------------------------------

  app.get("/api/audit-trail", (req, res) => {
    const page = Number(req.query.page ?? 1);
    const rawLimit = Number(req.query.limit ?? 25);

    if (!Number.isSafeInteger(page) || page < 1) {
      return res.status(400).json({
        message: "page must be a positive integer"
      });
    }

    if (!Number.isSafeInteger(rawLimit) || rawLimit < 1 || rawLimit > 100) {
      return res.status(400).json({
        message: "limit must be between 1 and 100"
      });
    }

    const filters = [];
    const params = [];

    if (req.query.user_id !== undefined) {
      const userId = Number(req.query.user_id);

      if (!Number.isSafeInteger(userId) || userId < 1) {
        return res.status(400).json({
          message: "user_id must be a positive integer"
        });
      }

      filters.push("a.user_id = ?");
      params.push(userId);
    }

    if (req.query.module) {
      filters.push("LOWER(a.module) = LOWER(?)");
      params.push(String(req.query.module).trim());
    }

    if (req.query.action) {
      filters.push("LOWER(a.action) = LOWER(?)");
      params.push(String(req.query.action).trim());
    }

    if (req.query.from) {
      filters.push("date(a.created_at) >= date(?)");
      params.push(String(req.query.from));
    }

    if (req.query.to) {
      filters.push("date(a.created_at) <= date(?)");
      params.push(String(req.query.to));
    }

    const whereClause = filters.length
      ? `WHERE ${filters.join(" AND ")}`
      : "";

    const total = db.prepare(`
      SELECT COUNT(*) AS total
      FROM activity_logs a
      ${whereClause}
    `).get(...params).total;

    const offset = (page - 1) * rawLimit;

    const activities = db.prepare(`
      SELECT
        a.id,
        a.user_id,
        u.name AS performed_by,
        u.email AS user_email,
        a.module,
        a.action,
        a.reference,
        a.details,
        a.created_at
      FROM activity_logs a
      LEFT JOIN users u ON u.id = a.user_id
      ${whereClause}
      ORDER BY a.id DESC
      LIMIT ? OFFSET ?
    `).all(...params, rawLimit, offset);

    res.json({
      activities,
      pagination: {
        page,
        limit: rawLimit,
        total,
        totalPages: Math.ceil(total / rawLimit)
      },
      filters: {
        user_id: req.query.user_id ?? null,
        module: req.query.module ?? null,
        action: req.query.action ?? null,
        from: req.query.from ?? null,
        to: req.query.to ?? null
      }
    });
  });

  // --------------------------------------------------
  // GET /api/audit-trail/:id
  // Individual audit event details
  // --------------------------------------------------

  app.get("/api/audit-trail/:id", (req, res) => {
    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id) || id < 1) {
      return res.status(400).json({
        message: "Invalid audit event ID"
      });
    }

    const activity = db.prepare(`
      SELECT
        a.id,
        a.user_id,
        u.name AS performed_by,
        u.email AS user_email,
        a.module,
        a.action,
        a.reference,
        a.details,
        a.created_at
      FROM activity_logs a
      LEFT JOIN users u ON u.id = a.user_id
      WHERE a.id = ?
    `).get(id);

    if (!activity) {
      return res.status(404).json({
        message: "Audit event not found"
      });
    }

    res.json({ activity });
  });

  console.log("Phase 12 audit trail routes registered successfully");
}
