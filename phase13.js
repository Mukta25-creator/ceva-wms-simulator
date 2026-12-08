export function generateAutomaticAlerts(db) {
    const alerts = [];

    // 1. LOW STOCK
    // Only configured warehouse/SKU thresholds are evaluated.
    const lowStockItems = db.prepare(`
      SELECT
        t.warehouse_id,
        t.sku_id,
        w.name AS warehouse_name,
        s.code AS sku_code,
        t.minimum_available_qty,
        COALESCE((
          SELECT SUM(
            MAX(i.quantity - i.allocated_qty, 0)
          )
          FROM inventory i
          WHERE i.warehouse_id = t.warehouse_id
            AND i.sku_id = t.sku_id
            AND i.status = 'AVAILABLE'
        ), 0) AS available_qty
      FROM inventory_alert_thresholds t
      JOIN warehouses w ON w.id = t.warehouse_id
      JOIN skus s ON s.id = t.sku_id
    `).all();

    for (const item of lowStockItems) {
      if (item.available_qty < item.minimum_available_qty) {
        alerts.push({
          source_key: `auto:LOW_STOCK:${item.warehouse_id}:${item.sku_id}`,
          warehouse_id: item.warehouse_id,
          notification_type: "LOW_STOCK",
          priority: item.available_qty === 0 ? "CRITICAL" : "HIGH",
          title: "Low Stock Alert",
          message:
            `${item.sku_code} has ${item.available_qty} available units ` +
            `against a minimum threshold of ${item.minimum_available_qty} ` +
            `at ${item.warehouse_name}.`,
          reference: item.sku_code
        });
      }
    }

    // 2. PENDING / DELAYED REPLENISHMENT
    const replenishments = db.prepare(`
      SELECT
        r.id,
        r.task_number,
        r.status,
        r.created_at,
        l.warehouse_id,
        w.name AS warehouse_name
      FROM replenishment_tasks r
      LEFT JOIN locations l ON l.id = r.destination_location_id
      LEFT JOIN warehouses w ON w.id = l.warehouse_id
      WHERE UPPER(r.status) NOT IN ('COMPLETED', 'CANCELLED', 'CLOSED')
        AND datetime(r.created_at) <= datetime('now', '-24 hours')
    `).all();

    for (const task of replenishments) {
      alerts.push({
        source_key: `auto:REPLENISHMENT:${task.id}`,
        warehouse_id: task.warehouse_id,
        notification_type: "REPLENISHMENT",
        priority: "HIGH",
        title: "Replenishment Task Delayed",
        message:
          `Replenishment task ${task.task_number} has remained ` +
          `in ${task.status} status for more than 24 hours.`,
        reference: task.task_number
      });
    }

    // 3. OVERDUE INBOUND ASN
    const overdueAsns = db.prepare(`
      SELECT
        a.id,
        a.asn_number,
        a.warehouse_id,
        a.expected_arrival,
        a.supplier_name,
        w.name AS warehouse_name
      FROM asns a
      LEFT JOIN warehouses w ON w.id = a.warehouse_id
      WHERE UPPER(a.status) NOT IN (
        'RECEIVED', 'COMPLETED', 'CANCELLED', 'CLOSED'
      )
        AND date(a.expected_arrival) < date('now')
    `).all();

    for (const asn of overdueAsns) {
      alerts.push({
        source_key: `auto:INBOUND_DELAY:${asn.id}`,
        warehouse_id: asn.warehouse_id,
        notification_type: "INBOUND_DELAY",
        priority: "HIGH",
        title: "Overdue Inbound Shipment",
        message:
          `ASN ${asn.asn_number} from ${asn.supplier_name || "supplier"} ` +
          `has passed its expected arrival date (${asn.expected_arrival}).`,
        reference: asn.asn_number
      });
    }

    // 4. DELAYED ORDERS
    const delayedOrders = db.prepare(`
      SELECT
        id,
        order_number,
        warehouse_id,
        status,
        created_at
      FROM orders
      WHERE UPPER(status) NOT IN (
        'SHIPPED', 'DELIVERED', 'CANCELLED', 'CLOSED'
      )
        AND datetime(created_at) <= datetime('now', '-24 hours')
    `).all();

    for (const order of delayedOrders) {
      alerts.push({
        source_key: `auto:ORDER_DELAY:${order.id}`,
        warehouse_id: order.warehouse_id,
        notification_type: "ORDER_DELAY",
        priority: "HIGH",
        title: "Order Processing Delay",
        message:
          `Order ${order.order_number} has remained in ` +
          `${order.status} status for more than 24 hours.`,
        reference: order.order_number
      });
    }

    // 5. OPEN WAREHOUSE EXCEPTIONS
    const exceptions = db.prepare(`
      SELECT
        id,
        reference,
        warehouse_id,
        status,
        priority,
        description,
        detected_at
      FROM warehouse_exceptions
      WHERE UPPER(status) IN ('NEW', 'IN_PROGRESS')
    `).all();

    for (const exception of exceptions) {
      alerts.push({
        source_key: `auto:EXCEPTION:${exception.id}`,
        warehouse_id: exception.warehouse_id,
        notification_type: "EXCEPTION",
        priority: exception.priority || "MEDIUM",
        title: "Open Warehouse Exception",
        message:
          `${exception.reference || `Exception #${exception.id}`} ` +
          `requires attention. Status: ${exception.status}. ` +
          `${exception.description || ""}`,
        reference: exception.reference || `EX-${exception.id}`
      });
    }

    // Insert new alerts, update existing ones, and reactivate
    // previously inactive alerts without resetting read status
    // when an alert is still active.
    const activeKeys = new Set();
    let createdCount = 0;
    let reactivatedCount = 0;
    let updatedCount = 0;

    const saveAlerts = db.transaction(() => {
      for (const alert of alerts) {
        activeKeys.add(alert.source_key);

        const existing = db.prepare(`
          SELECT id, is_active
          FROM notifications
          WHERE source_key = ?
        `).get(alert.source_key);

        if (!existing) {
          db.prepare(`
            INSERT INTO notifications (
              user_id,
              warehouse_id,
              notification_type,
              priority,
              title,
              message,
              reference,
              source_key,
              is_read,
              is_active
            )
            VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, 0, 1)
          `).run(
            alert.warehouse_id,
            alert.notification_type,
            alert.priority,
            alert.title,
            alert.message,
            alert.reference,
            alert.source_key
          );

          createdCount++;
        } else if (existing.is_active === 0) {
          db.prepare(`
            UPDATE notifications
            SET
              warehouse_id = ?,
              priority = ?,
              title = ?,
              message = ?,
              reference = ?,
              is_active = 1,
              is_read = 0
            WHERE id = ?
          `).run(
            alert.warehouse_id,
            alert.priority,
            alert.title,
            alert.message,
            alert.reference,
            existing.id
          );

          reactivatedCount++;
        } else {
          db.prepare(`
            UPDATE notifications
            SET
              warehouse_id = ?,
              priority = ?,
              title = ?,
              message = ?,
              reference = ?
            WHERE id = ?
          `).run(
            alert.warehouse_id,
            alert.priority,
            alert.title,
            alert.message,
            alert.reference,
            existing.id
          );

          updatedCount++;
        }
      }

      // Deactivate automated alerts whose underlying issues
      // are no longer active. Keep their history in the database.
      const previousAlerts = db.prepare(`
        SELECT id, source_key
        FROM notifications
        WHERE source_key LIKE 'auto:%'
          AND is_active = 1
      `).all();

      let deactivatedCount = 0;

      for (const previous of previousAlerts) {
        if (!activeKeys.has(previous.source_key)) {
          db.prepare(`
            UPDATE notifications
            SET is_active = 0
            WHERE id = ?
          `).run(previous.id);

          deactivatedCount++;
        }
      }

      return deactivatedCount;
    });

    const deactivatedCount = saveAlerts();

    return {
      message: "Automatic notification generation completed",
      summary: {
        detected: alerts.length,
        created: createdCount,
        updated: updatedCount,
        reactivated: reactivatedCount,
        deactivated: deactivatedCount
      },
      alertTypes: {
        lowStock: lowStockItems.filter(
          item => item.available_qty < item.minimum_available_qty
        ).length,
        replenishment: replenishments.length,
        inboundDelay: overdueAsns.length,
        orderDelay: delayedOrders.length,
        exceptions: exceptions.length
      }
    };
}

export function registerPhase13Routes(app, db) {
  // =====================================================
  // PHASE 13: NOTIFICATIONS & AUTOMATIC ALERT GENERATION
  // =====================================================

  db.exec(`
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id),
      warehouse_id INTEGER REFERENCES warehouses(id),
      notification_type TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'MEDIUM'
        CHECK(priority IN ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW')),
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      reference TEXT DEFAULT '',
      is_read INTEGER NOT NULL DEFAULT 0
        CHECK(is_read IN (0, 1)),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_notifications_user
    ON notifications(user_id);

    CREATE INDEX IF NOT EXISTS idx_notifications_read
    ON notifications(is_read);

    CREATE INDEX IF NOT EXISTS idx_notifications_created
    ON notifications(created_at);
  `);

  // Safe, repeatable migrations
  const notificationColumns = db.prepare(
    "PRAGMA table_info(notifications)"
  ).all().map(column => column.name);

  if (!notificationColumns.includes("source_key")) {
    db.exec("ALTER TABLE notifications ADD COLUMN source_key TEXT");
  }

  if (!notificationColumns.includes("is_active")) {
    db.exec(`
      ALTER TABLE notifications
      ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1
    `);
  }

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_source_key
    ON notifications(source_key)
    WHERE source_key IS NOT NULL;

    CREATE TABLE IF NOT EXISTS inventory_alert_thresholds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      sku_id INTEGER NOT NULL REFERENCES skus(id),
      minimum_available_qty REAL NOT NULL
        CHECK(minimum_available_qty >= 0),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(warehouse_id, sku_id)
    );
  `);

  // -----------------------------------------------------
  // GET UNREAD NOTIFICATION COUNT
  // -----------------------------------------------------

  app.get("/api/notifications/unread-count", (req, res) => {
    const result = db.prepare(`
      SELECT COUNT(*) AS unread_count
      FROM notifications
      WHERE is_read = 0
        AND is_active = 1
        AND (user_id IS NULL OR user_id = ?)
    `).get(req.user.id);

    res.json({ unreadCount: result.unread_count });
  });

  // -----------------------------------------------------
  // GET NOTIFICATIONS WITH FILTERS AND PAGINATION
  // -----------------------------------------------------

  app.get("/api/notifications", (req, res) => {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(req.query.limit, 10) || 25)
    );

    const conditions = [
      "n.is_active = 1",
      "(n.user_id IS NULL OR n.user_id = ?)"
    ];

    const params = [req.user.id];

    if (req.query.type) {
      conditions.push("n.notification_type = ?");
      params.push(String(req.query.type).toUpperCase());
    }

    if (req.query.priority) {
      const priority = String(req.query.priority).toUpperCase();

      if (!["CRITICAL", "HIGH", "MEDIUM", "LOW"].includes(priority)) {
        return res.status(400).json({
          message: "Invalid notification priority"
        });
      }

      conditions.push("n.priority = ?");
      params.push(priority);
    }

    if (req.query.status) {
      const status = String(req.query.status).toLowerCase();

      if (!["read", "unread"].includes(status)) {
        return res.status(400).json({
          message: "Status must be read or unread"
        });
      }

      conditions.push("n.is_read = ?");
      params.push(status === "read" ? 1 : 0);
    }

    if (req.query.warehouse_id) {
      const warehouseId = Number(req.query.warehouse_id);

      if (!Number.isInteger(warehouseId) || warehouseId <= 0) {
        return res.status(400).json({
          message: "Invalid warehouse ID"
        });
      }

      conditions.push("n.warehouse_id = ?");
      params.push(warehouseId);
    }

    const whereClause = conditions.join(" AND ");

    const total = db.prepare(`
      SELECT COUNT(*) AS total
      FROM notifications n
      WHERE ${whereClause}
    `).get(...params).total;

    const items = db.prepare(`
      SELECT
        n.id,
        n.user_id,
        n.warehouse_id,
        w.name AS warehouse_name,
        n.notification_type,
        n.priority,
        n.title,
        n.message,
        n.reference,
        n.is_read,
        n.created_at
      FROM notifications n
      LEFT JOIN warehouses w ON w.id = n.warehouse_id
      WHERE ${whereClause}
      ORDER BY n.created_at DESC, n.id DESC
      LIMIT ? OFFSET ?
    `).all(...params, limit, (page - 1) * limit);

    const unreadCount = db.prepare(`
      SELECT COUNT(*) AS count
      FROM notifications
      WHERE is_read = 0
        AND is_active = 1
        AND (user_id IS NULL OR user_id = ?)
    `).get(req.user.id).count;

    res.json({
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit)
      },
      unreadCount
    });
  });

  // -----------------------------------------------------
  // INVENTORY ALERT THRESHOLDS
  // -----------------------------------------------------

  app.get("/api/notifications/thresholds", (req, res) => {
    const items = db.prepare(`
      SELECT
        t.id,
        t.warehouse_id,
        w.name AS warehouse_name,
        t.sku_id,
        s.code AS sku_code,
        s.description AS sku_description,
        t.minimum_available_qty,
        t.created_at,
        t.updated_at
      FROM inventory_alert_thresholds t
      JOIN warehouses w ON w.id = t.warehouse_id
      JOIN skus s ON s.id = t.sku_id
      ORDER BY w.name, s.code
    `).all();

    res.json({ items });
  });

  app.put("/api/notifications/thresholds", (req, res) => {
    const warehouseId = Number(req.body.warehouse_id);
    const skuId = Number(req.body.sku_id);
    const minimumQty = Number(req.body.minimum_available_qty);

    if (
      !Number.isInteger(warehouseId) ||
      warehouseId <= 0 ||
      !Number.isInteger(skuId) ||
      skuId <= 0 ||
      !Number.isFinite(minimumQty) ||
      minimumQty < 0
    ) {
      return res.status(400).json({
        message: "Provide valid warehouse_id, sku_id and minimum_available_qty"
      });
    }

    const warehouse = db.prepare(
      "SELECT id FROM warehouses WHERE id = ?"
    ).get(warehouseId);

    const sku = db.prepare(
      "SELECT id FROM skus WHERE id = ?"
    ).get(skuId);

    if (!warehouse || !sku) {
      return res.status(404).json({
        message: "Warehouse or SKU not found"
      });
    }

    db.prepare(`
      INSERT INTO inventory_alert_thresholds (
        warehouse_id,
        sku_id,
        minimum_available_qty
      )
      VALUES (?, ?, ?)
      ON CONFLICT(warehouse_id, sku_id)
      DO UPDATE SET
        minimum_available_qty = excluded.minimum_available_qty,
        updated_at = CURRENT_TIMESTAMP
    `).run(warehouseId, skuId, minimumQty);

    res.json({
      message: "Inventory alert threshold saved",
      warehouse_id: warehouseId,
      sku_id: skuId,
      minimum_available_qty: minimumQty
    });
  });

  // -----------------------------------------------------
  // AUTOMATIC ALERT GENERATION
  // -----------------------------------------------------

  app.post("/api/notifications/generate", (req, res) => {
    res.json(generateAutomaticAlerts(db));
  });

  // -----------------------------------------------------
  // MARK ALL OWN/GLOBAL ACTIVE NOTIFICATIONS AS READ
  // -----------------------------------------------------

  app.patch("/api/notifications/read-all", (req, res) => {
    const result = db.prepare(`
      UPDATE notifications
      SET is_read = 1
      WHERE is_read = 0
        AND is_active = 1
        AND (user_id IS NULL OR user_id = ?)
    `).run(req.user.id);

    res.json({
      message: "Notifications marked as read",
      updatedCount: result.changes
    });
  });

  // -----------------------------------------------------
  // MARK ONE OWN/GLOBAL ACTIVE NOTIFICATION AS READ
  // -----------------------------------------------------

  app.patch("/api/notifications/:id/read", (req, res) => {
    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({
        message: "Invalid notification ID"
      });
    }

    const result = db.prepare(`
      UPDATE notifications
      SET is_read = 1
      WHERE id = ?
        AND is_active = 1
        AND (user_id IS NULL OR user_id = ?)
    `).run(id, req.user.id);

    if (result.changes === 0) {
      return res.status(404).json({
        message: "Notification not found"
      });
    }

    res.json({
      message: "Notification marked as read",
      id
    });
  });

  console.log("Phase 13 notification and automatic alert APIs registered successfully");
}
