export function registerPhase8Routes(app, db) {

  // --------------------------------------------------
  // COMMON HELPERS
  // --------------------------------------------------

  function getWarehouseId(req, res) {
    const raw = req.query.warehouse_id;

    if (raw === undefined || raw === "") {
      return null;
    }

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

  function warehouseParams(id) {
    return [id, id];
  }

  // --------------------------------------------------
  // 1. EXECUTIVE OVERVIEW
  // GET /api/analytics/overview
  // --------------------------------------------------

  app.get("/api/analytics/overview", (_req, res) => {
    const one = (sql) => db.prepare(sql).get().value ?? 0;

    const inventory = db.prepare(`
      SELECT
        COALESCE(SUM(quantity), 0) AS total_units,
        COALESCE(SUM(
          CASE WHEN status = 'AVAILABLE'
          THEN MAX(quantity - allocated_qty, 0)
          ELSE 0 END
        ), 0) AS available_units,
        COALESCE(SUM(allocated_qty), 0) AS allocated_units,
        COUNT(DISTINCT CASE WHEN quantity > 0 THEN sku_id END) AS stocked_skus
      FROM inventory
    `).get();

    const orders = db.prepare(`
      SELECT
        COUNT(*) AS total_orders,
        SUM(CASE WHEN status IN ('CREATED','RELEASED','ON_HOLD')
          THEN 1 ELSE 0 END) AS open_orders,
        SUM(CASE WHEN status = 'ON_HOLD'
          THEN 1 ELSE 0 END) AS on_hold_orders,
        SUM(CASE WHEN status = 'SHIPPED'
          THEN 1 ELSE 0 END) AS shipped_orders
      FROM orders
    `).get();

    const inbound = db.prepare(`
      SELECT
        COUNT(*) AS total_asns,
        SUM(CASE WHEN status NOT IN ('RECEIVED','CANCELLED')
          THEN 1 ELSE 0 END) AS open_asns
      FROM asns
    `).get();

    const putaway = db.prepare(`
      SELECT
        COUNT(*) AS total_tasks,
        SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END) AS pending_tasks,
        SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END) AS completed_tasks
      FROM putaway_tasks
    `).get();

    const returns = db.prepare(`
      SELECT
        COUNT(*) AS total_returns,
        SUM(CASE WHEN status = 'DISPOSITIONED' THEN 1 ELSE 0 END)
          AS dispositioned_returns,
        COALESCE(SUM(received_qty), 0) AS received_return_units
      FROM return_authorizations
    `).get();

    res.json({
      warehouses: one(
        "SELECT COUNT(*) AS value FROM warehouses WHERE status = 'ACTIVE'"
      ),
      activeSkus: one(
        "SELECT COUNT(*) AS value FROM skus WHERE status = 'ACTIVE'"
      ),
      inventory: {
        totalUnits: inventory.total_units,
        availableUnits: inventory.available_units,
        allocatedUnits: inventory.allocated_units,
        stockedSkus: inventory.stocked_skus
      },
      orders: {
        total: orders.total_orders ?? 0,
        open: orders.open_orders ?? 0,
        onHold: orders.on_hold_orders ?? 0,
        shipped: orders.shipped_orders ?? 0
      },
      inbound: {
        totalAsns: inbound.total_asns ?? 0,
        openAsns: inbound.open_asns ?? 0,
        pendingPutawayTasks: putaway.pending_tasks ?? 0,
        completedPutawayTasks: putaway.completed_tasks ?? 0
      },
      returns: {
        total: returns.total_returns ?? 0,
        dispositioned: returns.dispositioned_returns ?? 0,
        receivedUnits: returns.received_return_units
      }
    });
  });

  // --------------------------------------------------
  // 2. INVENTORY ANALYTICS
  // GET /api/analytics/inventory
  // Optional: ?warehouse_id=1
  // --------------------------------------------------

  app.get("/api/analytics/inventory", (req, res) => {
    const warehouseId = getWarehouseId(req, res);
    if (warehouseId === undefined) return;

    const params = warehouseParams(warehouseId);

    const summary = db.prepare(`
      SELECT
        COUNT(DISTINCT i.sku_id) AS sku_count,
        COUNT(DISTINCT i.location_id) AS occupied_locations,
        COUNT(*) AS inventory_records,
        COALESCE(SUM(i.quantity), 0) AS total_units,
        COALESCE(SUM(
          CASE WHEN i.status = 'AVAILABLE'
          THEN MAX(i.quantity - i.allocated_qty, 0)
          ELSE 0 END
        ), 0) AS available_units,
        COALESCE(SUM(i.allocated_qty), 0) AS allocated_units,
        COALESCE(SUM(
          CASE WHEN i.status = 'QUARANTINE'
          THEN i.quantity ELSE 0 END
        ), 0) AS quarantined_units
      FROM inventory i
      WHERE (? IS NULL OR i.warehouse_id = ?)
    `).get(...params);

    const byWarehouse = db.prepare(`
      SELECT
        w.id AS warehouse_id,
        w.code AS warehouse_code,
        w.name AS warehouse_name,
        COALESCE(SUM(i.quantity), 0) AS total_units,
        COALESCE(SUM(
          CASE WHEN i.status = 'AVAILABLE'
          THEN MAX(i.quantity - i.allocated_qty, 0)
          ELSE 0 END
        ), 0) AS available_units
      FROM warehouses w
      LEFT JOIN inventory i ON i.warehouse_id = w.id
      WHERE (? IS NULL OR w.id = ?)
      GROUP BY w.id
      ORDER BY w.code
    `).all(...params);

    const bySku = db.prepare(`
      SELECT
        s.id AS sku_id,
        s.code AS sku_code,
        s.description,
        COALESCE(SUM(i.quantity), 0) AS total_units,
        COALESCE(SUM(i.allocated_qty), 0) AS allocated_units,
        COALESCE(SUM(
          CASE WHEN i.status = 'AVAILABLE'
          THEN MAX(i.quantity - i.allocated_qty, 0)
          ELSE 0 END
        ), 0) AS available_units
      FROM skus s
      LEFT JOIN inventory i ON i.sku_id = s.id
        AND (? IS NULL OR i.warehouse_id = ?)
      GROUP BY s.id
      ORDER BY total_units DESC, s.code
      LIMIT 20
    `).all(...params);

    const byLocation = db.prepare(`
      SELECT
        l.id AS location_id,
        l.code AS location_code,
        l.type AS location_type,
        w.code AS warehouse_code,
        COALESCE(SUM(i.quantity), 0) AS total_units,
        COUNT(DISTINCT CASE WHEN i.quantity > 0 THEN i.sku_id END)
          AS sku_count
      FROM locations l
      JOIN warehouses w ON w.id = l.warehouse_id
      LEFT JOIN inventory i ON i.location_id = l.id
      WHERE (? IS NULL OR l.warehouse_id = ?)
      GROUP BY l.id
      ORDER BY w.code, l.code
    `).all(...params);

    res.json({
      summary,
      byWarehouse,
      bySku,
      byLocation
    });
  });

  // --------------------------------------------------
  // 3. ORDER ANALYTICS
  // GET /api/analytics/orders
  // Optional: ?warehouse_id=1
  // --------------------------------------------------

  app.get("/api/analytics/orders", (req, res) => {
    const warehouseId = getWarehouseId(req, res);
    if (warehouseId === undefined) return;

    const params = warehouseParams(warehouseId);

    const summary = db.prepare(`
      SELECT
        COUNT(*) AS total_orders,
        SUM(CASE WHEN status = 'CREATED' THEN 1 ELSE 0 END)
          AS created_orders,
        SUM(CASE WHEN status = 'RELEASED' THEN 1 ELSE 0 END)
          AS released_orders,
        SUM(CASE WHEN status = 'ON_HOLD' THEN 1 ELSE 0 END)
          AS on_hold_orders,
        SUM(CASE WHEN status = 'SHIPPED' THEN 1 ELSE 0 END)
          AS shipped_orders
      FROM orders
      WHERE (? IS NULL OR warehouse_id = ?)
    `).get(...params);

    const units = db.prepare(`
      SELECT COALESCE(SUM(ol.ordered_qty), 0) AS ordered_units
      FROM order_lines ol
      JOIN orders o ON o.id = ol.order_id
      WHERE (? IS NULL OR o.warehouse_id = ?)
    `).get(...params);

    const picking = db.prepare(`
      SELECT
        COALESCE(SUM(a.allocated_qty), 0) AS allocated_units,
        COALESCE(SUM(a.picked_qty), 0) AS picked_units
      FROM allocations a
      JOIN order_lines ol ON ol.id = a.order_line_id
      JOIN orders o ON o.id = ol.order_id
      WHERE (? IS NULL OR o.warehouse_id = ?)
    `).get(...params);

    const packing = db.prepare(`
      SELECT COALESCE(SUM(cl.packed_qty), 0) AS packed_units
      FROM carton_lines cl
      JOIN cartons c ON c.id = cl.carton_id
      JOIN orders o ON o.id = c.order_id
      WHERE (? IS NULL OR o.warehouse_id = ?)
    `).get(...params);

    const byStatus = db.prepare(`
      SELECT status, COUNT(*) AS order_count
      FROM orders
      WHERE (? IS NULL OR warehouse_id = ?)
      GROUP BY status
      ORDER BY order_count DESC
    `).all(...params);

    res.json({
      summary,
      units: {
        ordered: units.ordered_units,
        allocated: picking.allocated_units,
        picked: picking.picked_units,
        packed: packing.packed_units
      },
      byStatus
    });
  });

  // --------------------------------------------------
  // 4. INBOUND ANALYTICS
  // GET /api/analytics/inbound
  // Optional: ?warehouse_id=1
  // --------------------------------------------------

  app.get("/api/analytics/inbound", (req, res) => {
    const warehouseId = getWarehouseId(req, res);
    if (warehouseId === undefined) return;

    const params = warehouseParams(warehouseId);

    const asns = db.prepare(`
      SELECT status, COUNT(*) AS count
      FROM asns
      WHERE (? IS NULL OR warehouse_id = ?)
      GROUP BY status
      ORDER BY count DESC
    `).all(...params);

    const receipts = db.prepare(`
      SELECT r.status, COUNT(*) AS count
      FROM inbound_receipts r
      WHERE (? IS NULL OR r.warehouse_id = ?)
      GROUP BY r.status
      ORDER BY count DESC
    `).all(...params);

    const putaway = db.prepare(`
      SELECT
        p.status,
        COUNT(*) AS task_count,
        COALESCE(SUM(p.quantity), 0) AS task_units,
        COALESCE(SUM(p.moved_qty), 0) AS moved_units
      FROM putaway_tasks p
      JOIN inbound_receipts r ON r.id = p.receipt_id
      WHERE (? IS NULL OR r.warehouse_id = ?)
      GROUP BY p.status
      ORDER BY task_count DESC
    `).all(...params);

    const quantities = db.prepare(`
      SELECT
        COALESCE(SUM(l.expected_qty), 0) AS expected_units,
        COALESCE(SUM(l.received_qty), 0) AS received_units,
        COALESCE(SUM(l.damaged_qty), 0) AS damaged_units,
        COALESCE(SUM(l.accepted_qty), 0) AS accepted_units
      FROM inbound_receipt_lines l
      JOIN inbound_receipts r ON r.id = l.receipt_id
      WHERE (? IS NULL OR r.warehouse_id = ?)
    `).get(...params);

    res.json({
      asns,
      receipts,
      putaway,
      quantities
    });
  });

  // --------------------------------------------------
  // 5. OUTBOUND ANALYTICS
  // GET /api/analytics/outbound
  // Optional: ?warehouse_id=1
  // --------------------------------------------------

  app.get("/api/analytics/outbound", (req, res) => {
    const warehouseId = getWarehouseId(req, res);
    if (warehouseId === undefined) return;

    const params = warehouseParams(warehouseId);

    const picking = db.prepare(`
      SELECT
        p.status,
        COUNT(*) AS task_count,
        COALESCE(SUM(p.picked_qty), 0) AS picked_units
      FROM pick_tasks p
      JOIN waves w ON w.id = p.wave_id
      WHERE (? IS NULL OR w.warehouse_id = ?)
      GROUP BY p.status
      ORDER BY task_count DESC
    `).all(...params);

    const cartons = db.prepare(`
      SELECT
        c.status,
        COUNT(*) AS carton_count,
        COALESCE(SUM(cl.packed_qty), 0) AS packed_units
      FROM cartons c
      JOIN orders o ON o.id = c.order_id
      LEFT JOIN carton_lines cl ON cl.carton_id = c.id
      WHERE (? IS NULL OR o.warehouse_id = ?)
      GROUP BY c.status
      ORDER BY carton_count DESC
    `).all(...params);

    const shipments = db.prepare(`
      SELECT
        s.status,
        COUNT(*) AS shipment_count
      FROM shipments s
      JOIN orders o ON o.id = s.order_id
      WHERE (? IS NULL OR o.warehouse_id = ?)
      GROUP BY s.status
      ORDER BY shipment_count DESC
    `).all(...params);

    const summary = db.prepare(`
      SELECT
        COUNT(*) AS total_shipments,
        COALESCE(
          SUM(CASE WHEN s.status = 'SHIPPED' THEN 1 ELSE 0 END),
          0
        ) AS shipped_shipments
      FROM shipments s
      JOIN orders o ON o.id = s.order_id
      WHERE (? IS NULL OR o.warehouse_id = ?)
    `).get(...params);

    res.json({
      summary,
      picking,
      cartons,
      shipments
    });
  });

  // --------------------------------------------------
  // 6. RETURNS ANALYTICS
  // GET /api/analytics/returns
  // Optional: ?warehouse_id=1
  // --------------------------------------------------

  app.get("/api/analytics/returns", (req, res) => {
    const warehouseId = getWarehouseId(req, res);
    if (warehouseId === undefined) return;

    const params = warehouseParams(warehouseId);

    const summary = db.prepare(`
      SELECT
        COUNT(*) AS total_returns,
        COALESCE(SUM(requested_qty), 0) AS requested_units,
        COALESCE(SUM(received_qty), 0) AS received_units,
        SUM(CASE WHEN status = 'OPEN' THEN 1 ELSE 0 END)
          AS open_returns,
        SUM(CASE WHEN status = 'RECEIVED' THEN 1 ELSE 0 END)
          AS received_returns,
        SUM(CASE WHEN status = 'INSPECTED' THEN 1 ELSE 0 END)
          AS inspected_returns,
        SUM(CASE WHEN status = 'DISPOSITIONED' THEN 1 ELSE 0 END)
          AS dispositioned_returns
      FROM return_authorizations
      WHERE (? IS NULL OR warehouse_id = ?)
    `).get(...params);

    const dispositions = db.prepare(`
      SELECT
        disposition,
        COUNT(*) AS return_count,
        COALESCE(SUM(disposition_qty), 0) AS units
      FROM return_authorizations
      WHERE disposition IS NOT NULL
        AND (? IS NULL OR warehouse_id = ?)
      GROUP BY disposition
      ORDER BY units DESC
    `).all(...params);

    res.json({
      summary,
      dispositions
    });
  });

  // --------------------------------------------------
  // 7. RECENT ACTIVITY
  // GET /api/analytics/activity
  // Optional: ?limit=20 (maximum 100)
  // --------------------------------------------------

  app.get("/api/analytics/activity", (req, res) => {
    const rawLimit = req.query.limit ?? 20;
    const limit = Number(rawLimit);

    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      return res.status(400).json({
        message: "limit must be an integer between 1 and 100"
      });
    }

    const activities = db.prepare(`
      SELECT
        a.id,
        a.module,
        a.action,
        a.reference,
        a.details,
        a.created_at,
        u.name AS performed_by
      FROM activity_logs a
      LEFT JOIN users u ON u.id = a.user_id
      ORDER BY a.id DESC
      LIMIT ?
    `).all(limit);

    const transactions = db.prepare(`
      SELECT
        t.id,
        t.transaction_type,
        t.quantity_change,
        t.reference,
        t.created_at,
        i.warehouse_id,
        w.code AS warehouse_code,
        s.code AS sku_code,
        s.description AS sku_description,
        l.code AS location_code
      FROM inventory_transactions t
      LEFT JOIN inventory i ON i.id = t.inventory_id
      LEFT JOIN warehouses w ON w.id = i.warehouse_id
      LEFT JOIN skus s ON s.id = i.sku_id
      LEFT JOIN locations l ON l.id = i.location_id
      ORDER BY t.id DESC
      LIMIT ?
    `).all(limit);

    res.json({
      activities,
      inventoryTransactions: transactions
    });
  });

  console.log("Phase 8 warehouse analytics routes registered successfully");
}
