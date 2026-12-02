
export function registerPhase9Routes(app, db) {

  // --------------------------------------------------
  // COMMON HELPERS
  // --------------------------------------------------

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
      res.status(404).json({ message: "Warehouse not found" });
      return undefined;
    }

    return id;
  }

  const params = id => [id, id];

  // --------------------------------------------------
  // 1. OPERATIONS OVERVIEW
  // GET /api/operations/overview
  // --------------------------------------------------

  app.get("/api/operations/overview", (req, res) => {
    const warehouseId = getWarehouseId(req, res);
    if (warehouseId === undefined) return;

    const p = params(warehouseId);

    const inventory = db.prepare(`
      SELECT
        COALESCE(SUM(quantity), 0) AS total_units,
        COALESCE(SUM(
          CASE WHEN status = 'AVAILABLE'
          THEN MAX(quantity - allocated_qty, 0)
          ELSE 0 END
        ), 0) AS available_units,
        COALESCE(SUM(
          CASE WHEN status = 'QUARANTINE'
          THEN quantity ELSE 0 END
        ), 0) AS quarantined_units
      FROM inventory
      WHERE (? IS NULL OR warehouse_id = ?)
    `).get(...p);

    const orders = db.prepare(`
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN status IN ('CREATED','RELEASED','ON_HOLD')
          THEN 1 ELSE 0 END) AS open,
        SUM(CASE WHEN status = 'SHIPPED'
          THEN 1 ELSE 0 END) AS shipped,
        SUM(CASE WHEN status = 'ON_HOLD'
          THEN 1 ELSE 0 END) AS on_hold
      FROM orders
      WHERE (? IS NULL OR warehouse_id = ?)
    `).get(...p);

    const inbound = db.prepare(`
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN status NOT IN ('RECEIVED','CANCELLED')
          THEN 1 ELSE 0 END) AS open
      FROM asns
      WHERE (? IS NULL OR warehouse_id = ?)
    `).get(...p);

    const tasks = db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM pick_tasks t
          JOIN allocations a ON a.id = t.allocation_id
          JOIN order_lines ol ON ol.id = a.order_line_id
          JOIN orders o ON o.id = ol.order_id
          WHERE t.status NOT IN ('COMPLETED','CANCELLED')
          AND (? IS NULL OR o.warehouse_id = ?))
        +
        (SELECT COUNT(*) FROM putaway_tasks t
          JOIN inbound_receipts r ON r.id = t.receipt_id
          WHERE t.status NOT IN ('COMPLETED','CANCELLED')
          AND (? IS NULL OR r.warehouse_id = ?))
        +
        (SELECT COUNT(*) FROM replenishment_tasks t
          JOIN inventory i ON i.id = t.source_inventory_id
          WHERE t.status NOT IN ('COMPLETED','CANCELLED')
          AND (? IS NULL OR i.warehouse_id = ?))
        +
        (SELECT COUNT(*) FROM cycle_counts t
          WHERE t.status NOT IN ('COMPLETED','CANCELLED')
          AND (? IS NULL OR t.warehouse_id = ?))
        AS active
    `).get(...p, ...p, ...p, ...p);

    const exceptions = db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM inbound_receipt_lines rl
          JOIN inbound_receipts r ON r.id = rl.receipt_id
          WHERE rl.damaged_qty > 0
          AND (? IS NULL OR r.warehouse_id = ?))
        +
        (SELECT COUNT(*) FROM inventory i
          WHERE i.status = 'QUARANTINE'
          AND (? IS NULL OR i.warehouse_id = ?))
        +
        (SELECT COUNT(*) FROM cycle_count_lines cl
          JOIN cycle_counts cc ON cc.id = cl.cycle_count_id
          WHERE cl.variance != 0
          AND (? IS NULL OR cc.warehouse_id = ?))
        +
        (SELECT COUNT(*) FROM stock_adjustments sa
          JOIN inventory i ON i.id = sa.inventory_id
          WHERE sa.status = 'REJECTED'
          AND (? IS NULL OR i.warehouse_id = ?))
        AS total
    `).get(...p, ...p, ...p, ...p);

    const warehouses = db.prepare(`
      SELECT COUNT(*) AS total
      FROM warehouses
      WHERE status = 'ACTIVE'
      AND (? IS NULL OR id = ?)
    `).get(...p);

    res.json({
      warehouses: warehouses.total,
      inventory: {
        totalUnits: inventory.total_units,
        availableUnits: inventory.available_units,
        quarantinedUnits: inventory.quarantined_units
      },
      orders: {
        total: orders.total || 0,
        open: orders.open || 0,
        shipped: orders.shipped || 0,
        onHold: orders.on_hold || 0
      },
      inbound: {
        total: inbound.total || 0,
        open: inbound.open || 0
      },
      activeTasks: tasks.active || 0,
      exceptions: exceptions.total || 0
    });
  });

  // --------------------------------------------------
  // 2. ACTIVE TASK MONITOR
  // GET /api/operations/tasks
  // --------------------------------------------------

  app.get("/api/operations/tasks", (req, res) => {
    const warehouseId = getWarehouseId(req, res);
    if (warehouseId === undefined) return;

    const p = params(warehouseId);

    const tasks = db.prepare(`
      SELECT * FROM (
        SELECT
          'PICKING' AS task_type,
          'PICK-' || t.id AS task_reference,
          o.order_number AS reference,
          w.id AS warehouse_id,
          w.code AS warehouse_code,
          t.status,
          t.assigned_to,
          t.created_at
        FROM pick_tasks t
        JOIN allocations a ON a.id = t.allocation_id
        JOIN order_lines ol ON ol.id = a.order_line_id
        JOIN orders o ON o.id = ol.order_id
        JOIN warehouses w ON w.id = o.warehouse_id
        WHERE t.status NOT IN ('COMPLETED','CANCELLED')

        UNION ALL

        SELECT
          'PUTAWAY',
          t.task_number,
          r.receipt_number,
          w.id,
          w.code,
          t.status,
          t.assigned_to,
          t.created_at
        FROM putaway_tasks t
        JOIN inbound_receipts r ON r.id = t.receipt_id
        JOIN warehouses w ON w.id = r.warehouse_id
        WHERE t.status NOT IN ('COMPLETED','CANCELLED')

        UNION ALL

        SELECT
          'REPLENISHMENT',
          t.task_number,
          t.reference,
          w.id,
          w.code,
          t.status,
          t.completed_by,
          t.created_at
        FROM replenishment_tasks t
        JOIN inventory i ON i.id = t.source_inventory_id
        JOIN warehouses w ON w.id = i.warehouse_id
        WHERE t.status NOT IN ('COMPLETED','CANCELLED')

        UNION ALL

        SELECT
          'CYCLE_COUNT',
          t.count_number,
          l.code,
          w.id,
          w.code,
          t.status,
          t.completed_by,
          t.created_at
        FROM cycle_counts t
        JOIN warehouses w ON w.id = t.warehouse_id
        LEFT JOIN locations l ON l.id = t.location_id
        WHERE t.status NOT IN ('COMPLETED','CANCELLED')
      ) active_tasks
      WHERE (? IS NULL OR warehouse_id = ?)
      ORDER BY created_at DESC
    `).all(...p);

    res.json({
      count: tasks.length,
      tasks
    });
  });

  // --------------------------------------------------
  // 3. WAREHOUSE EXCEPTION MONITOR
  // GET /api/operations/exceptions
  // --------------------------------------------------

  app.get("/api/operations/exceptions", (req, res) => {
    const warehouseId = getWarehouseId(req, res);
    if (warehouseId === undefined) return;

    const p = params(warehouseId);

    const exceptions = db.prepare(`
      SELECT * FROM (
        SELECT
          'DAMAGED_RECEIPT' AS exception_type,
          r.receipt_number AS reference,
          s.code AS sku_code,
          rl.damaged_qty AS quantity,
          'Damaged units recorded during receiving' AS description,
          r.warehouse_id,
          w.code AS warehouse_code,
          r.created_at
        FROM inbound_receipt_lines rl
        JOIN inbound_receipts r ON r.id = rl.receipt_id
        JOIN skus s ON s.id = rl.sku_id
        JOIN warehouses w ON w.id = r.warehouse_id
        WHERE rl.damaged_qty > 0

        UNION ALL

        SELECT
          'DELAYED_ASN',
          a.asn_number,
          NULL,
          NULL,
          'Expected arrival date has passed',
          a.warehouse_id,
          w.code,
          a.created_at
        FROM asns a
        JOIN warehouses w ON w.id = a.warehouse_id
        WHERE a.status NOT IN ('RECEIVED','CANCELLED')
          AND a.expected_arrival IS NOT NULL
          AND datetime(a.expected_arrival) < datetime('now')

        UNION ALL

        SELECT
          'QUARANTINED_INVENTORY',
          'INVENTORY-' || i.id,
          s.code,
          i.quantity,
          'Inventory is in quarantine status',
          i.warehouse_id,
          w.code,
          i.updated_at
        FROM inventory i
        JOIN skus s ON s.id = i.sku_id
        JOIN warehouses w ON w.id = i.warehouse_id
        WHERE i.status = 'QUARANTINE'

        UNION ALL

        SELECT
          'CYCLE_COUNT_VARIANCE',
          cc.count_number,
          s.code,
          cl.variance,
          'Physical count differs from system quantity',
          cc.warehouse_id,
          w.code,
          cc.created_at
        FROM cycle_count_lines cl
        JOIN cycle_counts cc ON cc.id = cl.cycle_count_id
        JOIN inventory i ON i.id = cl.inventory_id
        JOIN skus s ON s.id = i.sku_id
        JOIN warehouses w ON w.id = cc.warehouse_id
        WHERE cl.variance != 0

        UNION ALL

        SELECT
          'REJECTED_ADJUSTMENT',
          sa.adjustment_number,
          s.code,
          sa.quantity_change,
          'Stock adjustment was rejected',
          i.warehouse_id,
          w.code,
          sa.requested_at
        FROM stock_adjustments sa
        JOIN inventory i ON i.id = sa.inventory_id
        JOIN skus s ON s.id = i.sku_id
        JOIN warehouses w ON w.id = i.warehouse_id
        WHERE sa.status = 'REJECTED'
      ) exception_records
      WHERE (? IS NULL OR warehouse_id = ?)
      ORDER BY created_at DESC
    `).all(...p);

    res.json({
      count: exceptions.length,
      exceptions
    });
  });

  // --------------------------------------------------
  // 4. WAREHOUSE PERFORMANCE
  // GET /api/operations/performance
  // --------------------------------------------------

  app.get("/api/operations/performance", (req, res) => {
    const warehouseId = getWarehouseId(req, res);
    if (warehouseId === undefined) return;

    const warehouses = db.prepare(`
      SELECT
        w.id AS warehouse_id,
        w.code AS warehouse_code,
        w.name AS warehouse_name,

        (SELECT COUNT(*) FROM orders o
          WHERE o.warehouse_id = w.id) AS total_orders,

        (SELECT COUNT(*) FROM orders o
          WHERE o.warehouse_id = w.id
          AND o.status = 'SHIPPED') AS shipped_orders,

        (SELECT COUNT(*) FROM orders o
          WHERE o.warehouse_id = w.id
          AND o.status IN ('CREATED','RELEASED','ON_HOLD'))
          AS open_orders,

        (SELECT COUNT(*) FROM asns a
          WHERE a.warehouse_id = w.id) AS total_asns,

        (SELECT COUNT(*) FROM asns a
          WHERE a.warehouse_id = w.id
          AND a.status = 'RECEIVED') AS received_asns,

        (SELECT COALESCE(SUM(i.quantity), 0)
          FROM inventory i
          WHERE i.warehouse_id = w.id) AS inventory_units,

        (SELECT COUNT(*) FROM pick_tasks t
          JOIN allocations a ON a.id = t.allocation_id
          JOIN order_lines ol ON ol.id = a.order_line_id
          JOIN orders o ON o.id = ol.order_id
          WHERE o.warehouse_id = w.id
          AND t.status = 'COMPLETED') AS completed_picks,

        (SELECT COUNT(*) FROM putaway_tasks t
          JOIN inbound_receipts r ON r.id = t.receipt_id
          WHERE r.warehouse_id = w.id
          AND t.status = 'COMPLETED') AS completed_putaway

      FROM warehouses w
      WHERE w.status = 'ACTIVE'
      AND (? IS NULL OR w.id = ?)
      ORDER BY w.code
    `).all(...params(warehouseId));

    res.json({
      count: warehouses.length,
      warehouses
    });
  });

  // --------------------------------------------------
  // 5. RECENT ACTIVITY TIMELINE
  // GET /api/operations/activity?limit=20
  // --------------------------------------------------

  app.get("/api/operations/activity", (req, res) => {
    const warehouseId = getWarehouseId(req, res);
    if (warehouseId === undefined) return;

    const rawLimit = Number(req.query.limit || 20);

    if (!Number.isSafeInteger(rawLimit) || rawLimit < 1) {
      return res.status(400).json({
        message: "limit must be a positive integer"
      });
    }

    const limit = Math.min(rawLimit, 100);

    const activities = db.prepare(`
      SELECT
        a.id,
        a.module,
        a.action,
        a.reference,
        a.details,
        a.created_at,
        u.name AS user_name
      FROM activity_logs a
      LEFT JOIN users u ON u.id = a.user_id
      WHERE (
        ? IS NULL
        OR EXISTS (
          SELECT 1 FROM orders o
          WHERE o.order_number = a.reference
          AND o.warehouse_id = ?
        )
        OR EXISTS (
          SELECT 1 FROM asns x
          WHERE x.asn_number = a.reference
          AND x.warehouse_id = ?
        )
        OR EXISTS (
          SELECT 1 FROM inbound_receipts r
          WHERE r.receipt_number = a.reference
          AND r.warehouse_id = ?
        )
        OR EXISTS (
          SELECT 1 FROM warehouses w
          WHERE w.code = a.reference
          AND w.id = ?
        )
      )
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT ?
    `).all(
      warehouseId,
      warehouseId,
      warehouseId,
      warehouseId,
      warehouseId,
      limit
    );

    res.json({
      count: activities.length,
      activities
    });
  });

  console.log("Phase 9 warehouse operations routes registered successfully");
}
