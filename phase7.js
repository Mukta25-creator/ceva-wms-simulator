export function registerPhase7Routes(app, db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS return_authorizations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rma_number TEXT NOT NULL UNIQUE,
      order_id INTEGER NOT NULL,
      order_line_id INTEGER NOT NULL,
      sku_id INTEGER NOT NULL,
      warehouse_id INTEGER NOT NULL,
      requested_qty INTEGER NOT NULL,
      received_qty INTEGER NOT NULL DEFAULT 0,
      received_condition TEXT,
      inspection_condition TEXT,
      inspection_result TEXT,
      inspection_remarks TEXT DEFAULT '',
      disposition TEXT,
      disposition_qty INTEGER NOT NULL DEFAULT 0,
      inventory_id INTEGER,
      reason TEXT DEFAULT '',
      reference TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'OPEN',
      created_by INTEGER,
      received_by INTEGER,
      inspected_by INTEGER,
      disposed_by INTEGER,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      received_at TEXT,
      inspected_at TEXT,
      disposed_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_returns_order
      ON return_authorizations(order_id);

    CREATE INDEX IF NOT EXISTS idx_returns_status
      ON return_authorizations(status);
  `);

  function error(status, message) {
    const err = new Error(message);
    err.status = status;
    throw err;
  }

  function positiveInt(value, field) {
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number <= 0) {
      error(400, `${field} must be a positive whole number`);
    }
    return number;
  }

  function clean(value) {
    return String(value ?? '').trim();
  }

  function userId(req) {
    return req.user?.id ?? null;
  }

  function getReturn(id) {
    return db.prepare(`
      SELECT
        r.*,
        o.order_number,
        o.customer_name,
        s.code AS sku_code,
        s.description AS sku_description,
        w.code AS warehouse_code,
        w.name AS warehouse_name
      FROM return_authorizations r
      JOIN orders o ON o.id = r.order_id
      JOIN skus s ON s.id = r.sku_id
      JOIN warehouses w ON w.id = r.warehouse_id
      WHERE r.id = ?
    `).get(id);
  }

  function logActivity(req, action, reference, details) {
    db.prepare(`
      INSERT INTO activity_logs
        (user_id, module, action, reference, details)
      VALUES (?, 'RETURNS', ?, ?, ?)
    `).run(userId(req), action, reference, details);
  }

  // --------------------------------------------------
  // CREATE RETURN AUTHORIZATION
  // POST /api/returns
  // --------------------------------------------------
  app.post('/api/returns', (req, res) => {
    try {
      const orderId = positiveInt(req.body.order_id, 'order_id');
      const orderLineId = positiveInt(req.body.order_line_id, 'order_line_id');
      const requestedQty = positiveInt(req.body.requested_qty, 'requested_qty');

      const order = db.prepare(`
        SELECT id, order_number, warehouse_id, customer_name
        FROM orders
        WHERE id = ?
      `).get(orderId);

      if (!order) error(404, 'Order not found');

      const line = db.prepare(`
        SELECT id, order_id, sku_id, ordered_qty
        FROM order_lines
        WHERE id = ? AND order_id = ?
      `).get(orderLineId, orderId);

      if (!line) error(404, 'Order line does not belong to this order');

      const previousReturns = db.prepare(`
        SELECT COALESCE(SUM(requested_qty), 0) AS qty
        FROM return_authorizations
        WHERE order_line_id = ? AND status != 'CANCELLED'
      `).get(orderLineId).qty;

      const remainingQty = line.ordered_qty - previousReturns;

      if (requestedQty > remainingQty) {
        error(400, `Requested return exceeds the remaining returnable quantity (${remainingQty})`);
      }

      const rmaNumber = `RMA-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

      const result = db.prepare(`
        INSERT INTO return_authorizations (
          rma_number, order_id, order_line_id, sku_id,
          warehouse_id, requested_qty, reason, reference,
          status, created_by
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?)
      `).run(
        rmaNumber,
        orderId,
        orderLineId,
        line.sku_id,
        order.warehouse_id,
        requestedQty,
        clean(req.body.reason),
        clean(req.body.reference),
        userId(req)
      );

      logActivity(req, 'RETURN_CREATED', rmaNumber,
        `Return authorization created for ${requestedQty} units`);

      res.status(201).json({
        message: 'Return authorization created successfully',
        return: getReturn(result.lastInsertRowid)
      });
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message });
    }
  });

  // --------------------------------------------------
  // LIST RETURNS
  // GET /api/returns
  // Optional query: ?status=OPEN
  // --------------------------------------------------
  app.get('/api/returns', (req, res) => {
    try {
      const status = clean(req.query.status).toUpperCase();

      let rows;

      if (status) {
        rows = db.prepare(`
          SELECT r.*, o.order_number, o.customer_name,
                 s.code AS sku_code, s.description AS sku_description,
                 w.code AS warehouse_code
          FROM return_authorizations r
          JOIN orders o ON o.id = r.order_id
          JOIN skus s ON s.id = r.sku_id
          JOIN warehouses w ON w.id = r.warehouse_id
          WHERE r.status = ?
          ORDER BY r.id DESC
        `).all(status);
      } else {
        rows = db.prepare(`
          SELECT r.*, o.order_number, o.customer_name,
                 s.code AS sku_code, s.description AS sku_description,
                 w.code AS warehouse_code
          FROM return_authorizations r
          JOIN orders o ON o.id = r.order_id
          JOIN skus s ON s.id = r.sku_id
          JOIN warehouses w ON w.id = r.warehouse_id
          ORDER BY r.id DESC
        `).all();
      }

      res.json({ count: rows.length, returns: rows });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // --------------------------------------------------
  // GET ONE RETURN
  // GET /api/returns/:id
  // --------------------------------------------------
  app.get('/api/returns/:id', (req, res) => {
    try {
      const id = positiveInt(req.params.id, 'id');
      const record = getReturn(id);

      if (!record) error(404, 'Return authorization not found');

      res.json({ return: record });
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message });
    }
  });

  // --------------------------------------------------
  // RECEIVE RETURNED GOODS
  // POST /api/returns/:id/receive
  // Body: { "received_qty": 5, "received_condition": "GOOD" }
  // --------------------------------------------------
  app.post('/api/returns/:id/receive', (req, res) => {
    try {
      const id = positiveInt(req.params.id, 'id');
      const record = getReturn(id);

      if (!record) error(404, 'Return authorization not found');
      if (record.status !== 'OPEN') {
        error(409, 'Only OPEN returns can be received');
      }

      const receivedQty = positiveInt(req.body.received_qty, 'received_qty');

      if (receivedQty > record.requested_qty) {
        error(400, 'Received quantity cannot exceed the authorized quantity');
      }

      const condition = clean(req.body.received_condition).toUpperCase();
      const allowedConditions = ['GOOD', 'DAMAGED', 'DEFECTIVE', 'UNKNOWN'];

      if (!allowedConditions.includes(condition)) {
        error(400, 'received_condition must be GOOD, DAMAGED, DEFECTIVE, or UNKNOWN');
      }

      db.prepare(`
        UPDATE return_authorizations
        SET received_qty = ?,
            received_condition = ?,
            status = 'RECEIVED',
            received_by = ?,
            received_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(receivedQty, condition, userId(req), id);

      logActivity(req, 'RETURN_RECEIVED', record.rma_number,
        `Received ${receivedQty} units`);

      res.json({
        message: 'Returned goods received successfully',
        return: getReturn(id)
      });
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message });
    }
  });

  // --------------------------------------------------
  // QUALITY INSPECTION
  // POST /api/returns/:id/inspect
  // --------------------------------------------------
  app.post('/api/returns/:id/inspect', (req, res) => {
    try {
      const id = positiveInt(req.params.id, 'id');
      const record = getReturn(id);

      if (!record) error(404, 'Return authorization not found');
      if (record.status !== 'RECEIVED') {
        error(409, 'Only RECEIVED returns can be inspected');
      }

      const condition = clean(req.body.condition).toUpperCase();
      const result = clean(req.body.result).toUpperCase();

      if (!['GOOD', 'DAMAGED', 'DEFECTIVE'].includes(condition)) {
        error(400, 'condition must be GOOD, DAMAGED, or DEFECTIVE');
      }

      if (!['PASS', 'FAIL', 'REVIEW'].includes(result)) {
        error(400, 'result must be PASS, FAIL, or REVIEW');
      }

      if (result === 'PASS' && condition !== 'GOOD') {
        error(400, 'A PASS inspection requires GOOD condition');
      }

      db.prepare(`
        UPDATE return_authorizations
        SET inspection_condition = ?,
            inspection_result = ?,
            inspection_remarks = ?,
            status = 'INSPECTED',
            inspected_by = ?,
            inspected_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(
        condition,
        result,
        clean(req.body.remarks),
        userId(req),
        id
      );

      logActivity(req, 'RETURN_INSPECTED', record.rma_number,
        `Inspection: ${condition} / ${result}`);

      res.json({
        message: 'Return inspection completed successfully',
        return: getReturn(id)
      });
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message });
    }
  });

  // --------------------------------------------------
  // DISPOSITION
  // POST /api/returns/:id/disposition
  //
  // RESTOCK / QUARANTINE require destination_location_id.
  // REPAIR / SCRAP do not add stock to inventory.
  // --------------------------------------------------
  app.post('/api/returns/:id/disposition', (req, res) => {
    try {
      const id = positiveInt(req.params.id, 'id');
      const record = getReturn(id);

      if (!record) error(404, 'Return authorization not found');
      if (record.status !== 'INSPECTED') {
        error(409, 'Return must be inspected before disposition');
      }

      const disposition = clean(req.body.disposition).toUpperCase();
      const allowed = ['RESTOCK', 'QUARANTINE', 'REPAIR', 'SCRAP'];

      if (!allowed.includes(disposition)) {
        error(400, 'disposition must be RESTOCK, QUARANTINE, REPAIR, or SCRAP');
      }

      if (disposition === 'RESTOCK' &&
          (record.inspection_result !== 'PASS' ||
           record.inspection_condition !== 'GOOD')) {
        error(400, 'Only items that pass inspection in GOOD condition can be restocked');
      }

      let inventoryId = null;

      const completeDisposition = db.transaction(() => {
        if (disposition === 'RESTOCK' || disposition === 'QUARANTINE') {
          const locationId = positiveInt(
            req.body.destination_location_id,
            'destination_location_id'
          );

          const location = db.prepare(`
            SELECT id, warehouse_id, code, status
            FROM locations
            WHERE id = ?
          `).get(locationId);

          if (!location) error(404, 'Destination location not found');

          if (location.warehouse_id !== record.warehouse_id) {
            error(400, 'Destination location must belong to the return warehouse');
          }

          if (location.status !== 'ACTIVE') {
            error(400, 'Destination location is not active');
          }

          const inventoryStatus =
            disposition === 'RESTOCK' ? 'AVAILABLE' : 'QUARANTINE';

          const existing = db.prepare(`
            SELECT id, quantity
            FROM inventory
            WHERE warehouse_id = ?
              AND location_id = ?
              AND sku_id = ?
              AND status = ?
              AND allocated_qty = 0
            LIMIT 1
          `).get(
            record.warehouse_id,
            locationId,
            record.sku_id,
            inventoryStatus
          );

          if (existing) {
            db.prepare(`
              UPDATE inventory
              SET quantity = quantity + ?,
                  updated_at = CURRENT_TIMESTAMP
              WHERE id = ?
            `).run(record.received_qty, existing.id);

            inventoryId = existing.id;
          } else {
            const inserted = db.prepare(`
              INSERT INTO inventory (
                warehouse_id, location_id, sku_id,
                pallet_id, lot_number, quantity,
                allocated_qty, status
              )
              VALUES (?, ?, ?, ?, ?, ?, 0, ?)
            `).run(
              record.warehouse_id,
              locationId,
              record.sku_id,
              '',
              '',
              record.received_qty,
              inventoryStatus
            );

            inventoryId = inserted.lastInsertRowid;
          }

          db.prepare(`
            INSERT INTO inventory_transactions (
              inventory_id, transaction_type, quantity_change,
              reference, performed_by
            )
            VALUES (?, ?, ?, ?, ?)
          `).run(
            inventoryId,
            disposition === 'RESTOCK' ? 'CUSTOMER_RETURN_RESTOCK' : 'CUSTOMER_RETURN_QUARANTINE',
            record.received_qty,
            record.rma_number,
            userId(req)
          );
        }

        db.prepare(`
          UPDATE return_authorizations
          SET disposition = ?,
              disposition_qty = received_qty,
              inventory_id = ?,
              status = 'DISPOSITIONED',
              disposed_by = ?,
              disposed_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(disposition, inventoryId, userId(req), id);
      });

      completeDisposition();

      logActivity(req, 'RETURN_DISPOSITIONED', record.rma_number,
        `Disposition: ${disposition}; quantity: ${record.received_qty}`);

      res.json({
        message: 'Return disposition completed successfully',
        return: getReturn(id)
      });
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message });
    }
  });

  // --------------------------------------------------
  // RETURNS SUMMARY REPORT
  // GET /api/reports/returns-summary
  // --------------------------------------------------
  app.get('/api/reports/returns-summary', (req, res) => {
    try {
      const summary = db.prepare(`
        SELECT
          COUNT(*) AS total_returns,
          COALESCE(SUM(requested_qty), 0) AS requested_units,
          COALESCE(SUM(received_qty), 0) AS received_units,
          COALESCE(SUM(CASE WHEN status = 'OPEN' THEN 1 ELSE 0 END), 0) AS open_returns,
          COALESCE(SUM(CASE WHEN status = 'RECEIVED' THEN 1 ELSE 0 END), 0) AS received_returns,
          COALESCE(SUM(CASE WHEN status = 'INSPECTED' THEN 1 ELSE 0 END), 0) AS inspected_returns,
          COALESCE(SUM(CASE WHEN status = 'DISPOSITIONED' THEN 1 ELSE 0 END), 0) AS dispositioned_returns,
          COALESCE(SUM(CASE WHEN disposition = 'RESTOCK' THEN disposition_qty ELSE 0 END), 0) AS restocked_units,
          COALESCE(SUM(CASE WHEN disposition = 'QUARANTINE' THEN disposition_qty ELSE 0 END), 0) AS quarantined_units,
          COALESCE(SUM(CASE WHEN disposition = 'REPAIR' THEN disposition_qty ELSE 0 END), 0) AS repair_units,
          COALESCE(SUM(CASE WHEN disposition = 'SCRAP' THEN disposition_qty ELSE 0 END), 0) AS scrapped_units
        FROM return_authorizations
      `).get();

      const dispositions = db.prepare(`
        SELECT disposition, COUNT(*) AS return_count,
               COALESCE(SUM(disposition_qty), 0) AS units
        FROM return_authorizations
        WHERE disposition IS NOT NULL
        GROUP BY disposition
        ORDER BY disposition
      `).all();

      res.json({ summary, dispositions });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  console.log('Phase 7 returns management routes registered successfully');
}
