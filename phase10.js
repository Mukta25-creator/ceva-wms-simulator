
import { randomUUID } from "node:crypto";

export function registerPhase10Routes(app, db) {

  // --------------------------------------------------
  // 1. DATABASE TABLES
  // --------------------------------------------------

  db.exec(`
    CREATE TABLE IF NOT EXISTS warehouse_exceptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_key TEXT UNIQUE,
      source_type TEXT NOT NULL,
      source_id INTEGER,
      reference TEXT,
      sku_code TEXT,
      quantity REAL,
      description TEXT NOT NULL,
      warehouse_id INTEGER NOT NULL,
      priority TEXT NOT NULL DEFAULT 'MEDIUM',
      status TEXT NOT NULL DEFAULT 'NEW',
      assigned_to INTEGER,
      created_by INTEGER,
      resolved_by INTEGER,
      resolution_note TEXT,
      detected_at TEXT,
      resolved_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (assigned_to) REFERENCES users(id),
      FOREIGN KEY (created_by) REFERENCES users(id),
      FOREIGN KEY (resolved_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS exception_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exception_id INTEGER NOT NULL,
      user_id INTEGER,
      action TEXT NOT NULL,
      old_status TEXT,
      new_status TEXT,
      note TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (exception_id)
        REFERENCES warehouse_exceptions(id),
      FOREIGN KEY (user_id)
        REFERENCES users(id)
    );

    CREATE INDEX IF NOT EXISTS idx_exceptions_warehouse
      ON warehouse_exceptions(warehouse_id);

    CREATE INDEX IF NOT EXISTS idx_exceptions_status
      ON warehouse_exceptions(status);

    CREATE INDEX IF NOT EXISTS idx_exception_history
      ON exception_history(exception_id);
  `);

  // --------------------------------------------------
  // 2. COMMON HELPERS
  // --------------------------------------------------

  const allowedStatuses = [
    "NEW",
    "IN_PROGRESS",
    "RESOLVED",
    "CLOSED"
  ];

  const allowedPriorities = [
    "LOW",
    "MEDIUM",
    "HIGH",
    "CRITICAL"
  ];

  function recordHistory(
    exceptionId,
    userId,
    action,
    oldStatus = null,
    newStatus = null,
    note = null
  ) {
    db.prepare(`
      INSERT INTO exception_history (
        exception_id,
        user_id,
        action,
        old_status,
        new_status,
        note
      )
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      exceptionId,
      userId || null,
      action,
      oldStatus,
      newStatus,
      note
    );

    if (userId) {
      db.prepare(`
        INSERT INTO activity_logs (
          user_id,
          module,
          action,
          reference,
          details,
          created_at
        )
        VALUES (?, 'EXCEPTIONS', ?, ?, ?, CURRENT_TIMESTAMP)
      `).run(
        userId,
        action,
        `EXCEPTION-${exceptionId}`,
        note || action
      );
    }
  }

  function getWarehouseId(req, res) {
    const raw = req.query.warehouse_id;

    if (raw === undefined || raw === "") return null;

    const id = Number(raw);

    if (!Number.isSafeInteger(id) || id <= 0) {
      res.status(400).json({
        message: "warehouse_id must be a positive integer"
      });
      return undefined;
    }

    const warehouse = db.prepare(
      "SELECT id FROM warehouses WHERE id = ?"
    ).get(id);

    if (!warehouse) {
      res.status(404).json({
        message: "Warehouse not found"
      });
      return undefined;
    }

    return id;
  }

  function getException(id) {
    return db.prepare(`
      SELECT
        e.*,
        w.code AS warehouse_code,
        w.name AS warehouse_name,
        u.name AS assigned_to_name,
        creator.name AS created_by_name,
        resolver.name AS resolved_by_name
      FROM warehouse_exceptions e
      JOIN warehouses w ON w.id = e.warehouse_id
      LEFT JOIN users u ON u.id = e.assigned_to
      LEFT JOIN users creator ON creator.id = e.created_by
      LEFT JOIN users resolver ON resolver.id = e.resolved_by
      WHERE e.id = ?
    `).get(id);
  }

  // --------------------------------------------------
  // 3. SYNCHRONIZE OPERATIONAL EXCEPTIONS
  // --------------------------------------------------

  function syncExceptions() {

    const sources = db.prepare(`
      SELECT
        'DAMAGED_RECEIPT' AS source_type,
        rl.id AS source_id,
        r.receipt_number AS reference,
        s.code AS sku_code,
        rl.damaged_qty AS quantity,
        'Damaged units recorded during receiving' AS description,
        r.warehouse_id,
        'HIGH' AS priority,
        r.created_at AS detected_at
      FROM inbound_receipt_lines rl
      JOIN inbound_receipts r ON r.id = rl.receipt_id
      JOIN skus s ON s.id = rl.sku_id
      WHERE rl.damaged_qty > 0

      UNION ALL

      SELECT
        'DELAYED_ASN',
        a.id,
        a.asn_number,
        NULL,
        NULL,
        'Expected arrival date has passed',
        a.warehouse_id,
        'MEDIUM',
        a.expected_arrival
      FROM asns a
      WHERE a.status NOT IN ('RECEIVED', 'CANCELLED')
        AND a.expected_arrival IS NOT NULL
        AND datetime(a.expected_arrival) < datetime('now')

      UNION ALL

      SELECT
        'QUARANTINED_INVENTORY',
        i.id,
        'INVENTORY-' || i.id,
        s.code,
        i.quantity,
        'Inventory is in quarantine status',
        i.warehouse_id,
        'HIGH',
        i.updated_at
      FROM inventory i
      JOIN skus s ON s.id = i.sku_id
      WHERE i.status = 'QUARANTINE'

      UNION ALL

      SELECT
        'CYCLE_COUNT_VARIANCE',
        cl.id,
        cc.count_number,
        s.code,
        cl.variance,
        'Physical count differs from system quantity',
        cc.warehouse_id,
        'HIGH',
        cc.created_at
      FROM cycle_count_lines cl
      JOIN cycle_counts cc ON cc.id = cl.cycle_count_id
      JOIN inventory i ON i.id = cl.inventory_id
      JOIN skus s ON s.id = i.sku_id
      WHERE cl.variance != 0

      UNION ALL

      SELECT
        'REJECTED_ADJUSTMENT',
        sa.id,
        sa.adjustment_number,
        s.code,
        sa.quantity_change,
        'Stock adjustment was rejected',
        i.warehouse_id,
        'MEDIUM',
        sa.requested_at
      FROM stock_adjustments sa
      JOIN inventory i ON i.id = sa.inventory_id
      JOIN skus s ON s.id = i.sku_id
      WHERE sa.status = 'REJECTED'
    `).all();

    const insertException = db.prepare(`
      INSERT OR IGNORE INTO warehouse_exceptions (
        source_key,
        source_type,
        source_id,
        reference,
        sku_code,
        quantity,
        description,
        warehouse_id,
        priority,
        status,
        detected_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'NEW', ?)
    `);

    const insertDetectionHistory = db.prepare(`
      INSERT INTO exception_history (
        exception_id,
        user_id,
        action,
        new_status,
        note
      )
      VALUES (?, NULL, 'DETECTED', 'NEW', ?)
    `);

    const syncTransaction = db.transaction(() => {
      let created = 0;

      for (const source of sources) {
        const sourceKey =
          `${source.source_type}:${source.source_id}`;

        const result = insertException.run(
          sourceKey,
          source.source_type,
          source.source_id,
          source.reference,
          source.sku_code,
          source.quantity,
          source.description,
          source.warehouse_id,
          source.priority,
          source.detected_at
        );

        if (result.changes > 0) {
          insertDetectionHistory.run(
            result.lastInsertRowid,
            `Automatically detected from ${source.source_type}`
          );
          created++;
        }
      }

      return created;
    });

    return syncTransaction();
  }

  // --------------------------------------------------
  // 4. EXCEPTION SUMMARY
  // GET /api/exceptions/summary
  // --------------------------------------------------

  app.get("/api/exceptions/summary", (req, res) => {
    const warehouseId = getWarehouseId(req, res);
    if (warehouseId === undefined) return;

    syncExceptions();

    const summary = db.prepare(`
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN status = 'NEW' THEN 1 ELSE 0 END) AS new_count,
        SUM(CASE WHEN status = 'IN_PROGRESS' THEN 1 ELSE 0 END) AS in_progress,
        SUM(CASE WHEN status = 'RESOLVED' THEN 1 ELSE 0 END) AS resolved,
        SUM(CASE WHEN status = 'CLOSED' THEN 1 ELSE 0 END) AS closed,
        SUM(CASE WHEN assigned_to IS NOT NULL THEN 1 ELSE 0 END) AS assigned,
        SUM(CASE WHEN priority = 'CRITICAL' THEN 1 ELSE 0 END) AS critical,
        SUM(CASE WHEN priority = 'HIGH' THEN 1 ELSE 0 END) AS high
      FROM warehouse_exceptions
      WHERE (? IS NULL OR warehouse_id = ?)
    `).get(warehouseId, warehouseId);

    res.json({ summary });
  });

  // --------------------------------------------------
  // 5. LIST EXCEPTIONS
  // GET /api/exceptions
  // --------------------------------------------------

  app.get("/api/exceptions", (req, res) => {
    const warehouseId = getWarehouseId(req, res);
    if (warehouseId === undefined) return;

    syncExceptions();

    const status = req.query.status;
    const priority = req.query.priority;
    const search = String(req.query.search || "").trim();

    if (status && !allowedStatuses.includes(status)) {
      return res.status(400).json({
        message: "Invalid exception status"
      });
    }

    if (priority && !allowedPriorities.includes(priority)) {
      return res.status(400).json({
        message: "Invalid exception priority"
      });
    }

    const exceptions = db.prepare(`
      SELECT
        e.*,
        w.code AS warehouse_code,
        w.name AS warehouse_name,
        u.name AS assigned_to_name
      FROM warehouse_exceptions e
      JOIN warehouses w ON w.id = e.warehouse_id
      LEFT JOIN users u ON u.id = e.assigned_to
      WHERE (? IS NULL OR e.warehouse_id = ?)
        AND (? IS NULL OR e.status = ?)
        AND (? IS NULL OR e.priority = ?)
        AND (
          ? = ''
          OR e.reference LIKE ?
          OR e.sku_code LIKE ?
          OR e.description LIKE ?
          OR e.source_type LIKE ?
        )
      ORDER BY
        CASE e.priority
          WHEN 'CRITICAL' THEN 1
          WHEN 'HIGH' THEN 2
          WHEN 'MEDIUM' THEN 3
          ELSE 4
        END,
        e.created_at DESC
    `).all(
      warehouseId,
      warehouseId,
      status || null,
      status || null,
      priority || null,
      priority || null,
      search,
      `%${search}%`,
      `%${search}%`,
      `%${search}%`,
      `%${search}%`
    );

    res.json({
      count: exceptions.length,
      exceptions
    });
  });

  // --------------------------------------------------
  // 6. CREATE MANUAL EXCEPTION
  // POST /api/exceptions
  // --------------------------------------------------

  app.post("/api/exceptions", (req, res) => {
    const {
      warehouse_id,
      source_type,
      reference,
      sku_code,
      quantity,
      description,
      priority
    } = req.body;

    const warehouseId = Number(warehouse_id);

    if (
      !Number.isSafeInteger(warehouseId) ||
      warehouseId <= 0
    ) {
      return res.status(400).json({
        message: "Valid warehouse_id is required"
      });
    }

    if (!db.prepare(
      "SELECT id FROM warehouses WHERE id = ?"
    ).get(warehouseId)) {
      return res.status(404).json({
        message: "Warehouse not found"
      });
    }

    if (!String(description || "").trim()) {
      return res.status(400).json({
        message: "Exception description is required"
      });
    }

    const selectedPriority = priority || "MEDIUM";

    if (!allowedPriorities.includes(selectedPriority)) {
      return res.status(400).json({
        message: "Invalid exception priority"
      });
    }

    const exceptionId = db.prepare(`
      INSERT INTO warehouse_exceptions (
        source_key,
        source_type,
        reference,
        sku_code,
        quantity,
        description,
        warehouse_id,
        priority,
        status,
        created_by,
        detected_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'NEW', ?, CURRENT_TIMESTAMP)
    `).run(
      `MANUAL:${randomUUID()}`,
      String(source_type || "MANUAL").trim(),
      reference || null,
      sku_code || null,
      quantity == null ? null : Number(quantity),
      String(description).trim(),
      warehouseId,
      selectedPriority,
      req.user.id
    ).lastInsertRowid;

    recordHistory(
      exceptionId,
      req.user.id,
      "CREATED",
      null,
      "NEW",
      "Manual exception created"
    );

    res.status(201).json({
      message: "Exception created successfully",
      exception: getException(exceptionId)
    });
  });

  // --------------------------------------------------
  // 7. EXCEPTION DETAILS
  // GET /api/exceptions/:id
  // --------------------------------------------------

  app.get("/api/exceptions/:id", (req, res) => {
    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({
        message: "Invalid exception ID"
      });
    }

    const exception = getException(id);

    if (!exception) {
      return res.status(404).json({
        message: "Exception not found"
      });
    }

    res.json({ exception });
  });

  // --------------------------------------------------
  // 8. ASSIGN EXCEPTION
  // PUT /api/exceptions/:id/assign
  // --------------------------------------------------

  app.put("/api/exceptions/:id/assign", (req, res) => {
    const id = Number(req.params.id);
    const exception = getException(id);

    if (!exception) {
      return res.status(404).json({
        message: "Exception not found"
      });
    }

    const assignedTo =
      req.body.assigned_to === null ||
      req.body.assigned_to === ""
        ? null
        : Number(req.body.assigned_to);

    if (
      assignedTo !== null &&
      (!Number.isSafeInteger(assignedTo) || assignedTo <= 0)
    ) {
      return res.status(400).json({
        message: "assigned_to must be a valid user ID or null"
      });
    }

    if (assignedTo !== null) {
      const user = db.prepare(`
        SELECT id FROM users
        WHERE id = ? AND active = 1
      `).get(assignedTo);

      if (!user) {
        return res.status(404).json({
          message: "Active user not found"
        });
      }
    }

    db.prepare(`
      UPDATE warehouse_exceptions
      SET assigned_to = ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(assignedTo, id);

    recordHistory(
      id,
      req.user.id,
      assignedTo === null ? "UNASSIGNED" : "ASSIGNED",
      exception.status,
      exception.status,
      assignedTo === null
        ? "Exception assignment removed"
        : `Assigned to user ID ${assignedTo}`
    );

    res.json({
      message: "Exception assignment updated",
      exception: getException(id)
    });
  });

  // --------------------------------------------------
  // 9. INVESTIGATION NOTES
  // POST /api/exceptions/:id/notes
  // --------------------------------------------------

  app.post("/api/exceptions/:id/notes", (req, res) => {
    const id = Number(req.params.id);
    const exception = getException(id);

    if (!exception) {
      return res.status(404).json({
        message: "Exception not found"
      });
    }

    const note = String(req.body.note || "").trim();

    if (!note) {
      return res.status(400).json({
        message: "Investigation note is required"
      });
    }

    recordHistory(
      id,
      req.user.id,
      "NOTE_ADDED",
      exception.status,
      exception.status,
      note
    );

    db.prepare(`
      UPDATE warehouse_exceptions
      SET updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(id);

    res.status(201).json({
      message: "Investigation note added successfully",
      exception_id: id
    });
  });

  // --------------------------------------------------
  // 10. UPDATE EXCEPTION STATUS
  // PUT /api/exceptions/:id/status
  // --------------------------------------------------

  app.put("/api/exceptions/:id/status", (req, res) => {
    const id = Number(req.params.id);
    const exception = getException(id);

    if (!exception) {
      return res.status(404).json({
        message: "Exception not found"
      });
    }

    const status = String(req.body.status || "").toUpperCase();
    const resolutionNote =
      String(req.body.resolution_note || "").trim();

    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({
        message: "Status must be NEW, IN_PROGRESS, RESOLVED or CLOSED"
      });
    }

    if (
      ["RESOLVED", "CLOSED"].includes(status) &&
      !resolutionNote
    ) {
      return res.status(400).json({
        message: "Resolution note is required"
      });
    }

    const resolved = ["RESOLVED", "CLOSED"].includes(status);

    const transaction = db.transaction(() => {
      db.prepare(`
        UPDATE warehouse_exceptions
        SET status = ?,
            resolution_note = ?,
            resolved_by = ?,
            resolved_at = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(
        status,
        resolved ? resolutionNote : null,
        resolved ? req.user.id : null,
        resolved ? new Date().toISOString() : null,
        id
      );

      recordHistory(
        id,
        req.user.id,
        "STATUS_CHANGED",
        exception.status,
        status,
        resolutionNote || `Status changed to ${status}`
      );
    });

    transaction();

    res.json({
      message: "Exception status updated successfully",
      exception: getException(id)
    });
  });

  // --------------------------------------------------
  // 11. EXCEPTION AUDIT HISTORY
  // GET /api/exceptions/:id/history
  // --------------------------------------------------

  app.get("/api/exceptions/:id/history", (req, res) => {
    const id = Number(req.params.id);

    if (!getException(id)) {
      return res.status(404).json({
        message: "Exception not found"
      });
    }

    const history = db.prepare(`
      SELECT
        h.*,
        u.name AS user_name,
        u.email AS user_email
      FROM exception_history h
      LEFT JOIN users u ON u.id = h.user_id
      WHERE h.exception_id = ?
      ORDER BY h.created_at DESC, h.id DESC
    `).all(id);

    res.json({
      exception_id: id,
      count: history.length,
      history
    });
  });

  console.log(
    "Phase 10 exception management routes registered successfully"
  );
}
