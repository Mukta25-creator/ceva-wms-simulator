
// ======================================================
// PHASE 6: INBOUND MANAGEMENT & PUTAWAY
// ======================================================

export function registerPhase6Routes(app, db) {
  const clean = (value) => String(value ?? "").trim();

  const positiveInt = (value) =>
    Number.isInteger(Number(value)) && Number(value) > 0;

  const wholeNumber = (value) =>
    Number.isInteger(Number(value)) && Number(value) >= 0;

  const httpError = (message, statusCode = 400) =>
    Object.assign(new Error(message), { statusCode });

  const uniqueNumber = (prefix) =>
    `${prefix}-${Date.now()}${Math.floor(100 + Math.random() * 900)}`;

  const userId = (req) => req.user?.id ?? null;

  function logActivity(user, module, action, reference, details) {
    db.prepare(`
      INSERT INTO activity_logs
        (user_id, module, action, reference, details)
      VALUES (?, ?, ?, ?, ?)
    `).run(user, module, action, reference, details);
  }

  function insertTransaction(inventoryId, type, quantity, reference, user) {
    db.prepare(`
      INSERT INTO inventory_transactions
        (inventory_id, transaction_type, quantity_change, reference, performed_by)
      VALUES (?, ?, ?, ?, ?)
    `).run(inventoryId, type, quantity, reference, user);
  }

  function getAsn(id) {
    return db.prepare(`
      SELECT a.*, w.code AS warehouse_code, w.name AS warehouse_name,
             u.name AS created_by_name
      FROM asns a
      JOIN warehouses w ON w.id = a.warehouse_id
      LEFT JOIN users u ON u.id = a.created_by
      WHERE a.id = ?
    `).get(id);
  }

  function getReceipt(id) {
    return db.prepare(`
      SELECT r.*, a.asn_number, a.supplier_name,
             w.code AS warehouse_code
      FROM inbound_receipts r
      JOIN asns a ON a.id = r.asn_id
      JOIN warehouses w ON w.id = r.warehouse_id
      WHERE r.id = ?
    `).get(id);
  }

  function getReceiptLine(receiptId, lineId) {
    return db.prepare(`
      SELECT rl.*, s.code AS sku_code,
             s.description AS sku_description
      FROM inbound_receipt_lines rl
      JOIN skus s ON s.id = rl.sku_id
      WHERE rl.id = ? AND rl.receipt_id = ?
    `).get(lineId, receiptId);
  }

  function getInventory(id) {
    return db.prepare(`
      SELECT i.*, l.code AS location_code,
             w.code AS warehouse_code,
             s.code AS sku_code,
             s.description AS sku_description
      FROM inventory i
      JOIN locations l ON l.id = i.location_id
      JOIN warehouses w ON w.id = i.warehouse_id
      JOIN skus s ON s.id = i.sku_id
      WHERE i.id = ?
    `).get(id);
  }

  function getPutawayTask(id) {
    return db.prepare(`
      SELECT p.*,
             s.code AS sku_code,
             s.description AS sku_description,
             w.code AS warehouse_code,
             fl.code AS source_location_code,
             tl.code AS destination_location_code,
             a.asn_number
      FROM putaway_tasks p
      JOIN inventory i ON i.id = p.source_inventory_id
      JOIN skus s ON s.id = i.sku_id
      JOIN warehouses w ON w.id = i.warehouse_id
      JOIN locations fl ON fl.id = p.source_location_id
      LEFT JOIN locations tl ON tl.id = p.destination_location_id
      JOIN inbound_receipts r ON r.id = p.receipt_id
      JOIN asns a ON a.id = r.asn_id
      WHERE p.id = ?
    `).get(id);
  }

  // ====================================================
  // PHASE 6 DATABASE TABLES
  // ====================================================

  db.exec(`
    CREATE TABLE IF NOT EXISTS asns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      asn_number TEXT NOT NULL UNIQUE,
      supplier_name TEXT NOT NULL,
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      expected_arrival TEXT,
      reference TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'OPEN',
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      received_at TEXT
    );

    CREATE TABLE IF NOT EXISTS asn_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      asn_id INTEGER NOT NULL REFERENCES asns(id),
      sku_id INTEGER NOT NULL REFERENCES skus(id),
      expected_qty INTEGER NOT NULL CHECK(expected_qty > 0),
      received_qty INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'OPEN',
      UNIQUE(asn_id, sku_id)
    );

    CREATE TABLE IF NOT EXISTS inbound_receipts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      receipt_number TEXT NOT NULL UNIQUE,
      asn_id INTEGER NOT NULL UNIQUE REFERENCES asns(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      status TEXT NOT NULL DEFAULT 'OPEN',
      received_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS inbound_receipt_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      receipt_id INTEGER NOT NULL REFERENCES inbound_receipts(id),
      asn_line_id INTEGER NOT NULL REFERENCES asn_lines(id),
      sku_id INTEGER NOT NULL REFERENCES skus(id),
      expected_qty INTEGER NOT NULL,
      received_qty INTEGER,
      damaged_qty INTEGER NOT NULL DEFAULT 0,
      accepted_qty INTEGER NOT NULL DEFAULT 0,
      inventory_id INTEGER REFERENCES inventory(id),
      status TEXT NOT NULL DEFAULT 'PENDING',
      UNIQUE(receipt_id, asn_line_id)
    );

    CREATE TABLE IF NOT EXISTS putaway_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_number TEXT NOT NULL UNIQUE,
      receipt_id INTEGER NOT NULL REFERENCES inbound_receipts(id),
      receipt_line_id INTEGER NOT NULL REFERENCES inbound_receipt_lines(id),
      source_inventory_id INTEGER NOT NULL REFERENCES inventory(id),
      source_location_id INTEGER NOT NULL REFERENCES locations(id),
      destination_location_id INTEGER REFERENCES locations(id),
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      moved_qty INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'PENDING',
      assigned_to INTEGER REFERENCES users(id),
      created_by INTEGER REFERENCES users(id),
      completed_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_asns_status
      ON asns(status);

    CREATE INDEX IF NOT EXISTS idx_asn_lines_asn
      ON asn_lines(asn_id);

    CREATE INDEX IF NOT EXISTS idx_receipts_status
      ON inbound_receipts(status);

    CREATE INDEX IF NOT EXISTS idx_putaway_status
      ON putaway_tasks(status);
  `);

  // ====================================================
  // RECEIVING LOCATION
  // ====================================================

  function getReceivingLocation(warehouseId) {
    let location = db.prepare(`
      SELECT * FROM locations
      WHERE warehouse_id = ?
        AND type = 'RECEIVING'
        AND status = 'ACTIVE'
      ORDER BY id
      LIMIT 1
    `).get(warehouseId);

    if (location) return location;

    let code = "RECEIVING-01";
    let suffix = 1;

    while (db.prepare(`
      SELECT id FROM locations
      WHERE warehouse_id = ? AND code = ?
    `).get(warehouseId, code)) {
      suffix++;
      code = `RECEIVING-${String(suffix).padStart(2, "0")}`;
    }

    const result = db.prepare(`
      INSERT INTO locations (warehouse_id, code, type, capacity, status)
      VALUES (?, ?, 'RECEIVING', 0, 'ACTIVE')
    `).run(warehouseId, code);

    return db.prepare(`
      SELECT * FROM locations WHERE id = ?
    `).get(result.lastInsertRowid);
  }

  // ====================================================
  // 6.1 CREATE ASN
  // ====================================================

  app.post("/api/asns", (req, res) => {
    try {
      const supplier = clean(req.body.supplier_name);
      const warehouseId = Number(req.body.warehouse_id);
      const expectedArrival = clean(req.body.expected_arrival);
      const reference = clean(req.body.reference);

      if (!supplier) {
        throw httpError("Supplier name is required");
      }

      if (!positiveInt(warehouseId)) {
        throw httpError("Valid warehouse_id is required");
      }

      const warehouse = db.prepare(`
        SELECT * FROM warehouses WHERE id = ? AND status = 'ACTIVE'
      `).get(warehouseId);

      if (!warehouse) {
        throw httpError("Active warehouse not found", 404);
      }

      const asnNumber = uniqueNumber("ASN");

      const result = db.prepare(`
        INSERT INTO asns
          (asn_number, supplier_name, warehouse_id,
           expected_arrival, reference, created_by)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        asnNumber,
        supplier,
        warehouseId,
        expectedArrival || null,
        reference,
        userId(req)
      );

      logActivity(
        userId(req),
        "INBOUND",
        "ASN_CREATED",
        asnNumber,
        `ASN created for supplier ${supplier}`
      );

      return res.status(201).json({
        message: "ASN created successfully",
        asn: getAsn(result.lastInsertRowid)
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        error: error.message
      });
    }
  });

  // ====================================================
  // GET ASN LIST
  // ====================================================

  app.get("/api/asns", (req, res) => {
    try {
      const rows = db.prepare(`
        SELECT a.*, w.code AS warehouse_code,
               COUNT(al.id) AS line_count,
               COALESCE(SUM(al.expected_qty), 0) AS expected_units,
               COALESCE(SUM(al.received_qty), 0) AS received_units
        FROM asns a
        JOIN warehouses w ON w.id = a.warehouse_id
        LEFT JOIN asn_lines al ON al.asn_id = a.id
        GROUP BY a.id
        ORDER BY a.id DESC
      `).all();

      return res.json({ count: rows.length, asns: rows });
    } catch (error) {
      return res.status(500).json({ error: error.message });
    }
  });

  // ====================================================
  // GET ASN DETAILS
  // ====================================================

  app.get("/api/asns/:id", (req, res) => {
    try {
      const id = Number(req.params.id);

      if (!positiveInt(id)) throw httpError("Invalid ASN ID");

      const asn = getAsn(id);
      if (!asn) throw httpError("ASN not found", 404);

      const lines = db.prepare(`
        SELECT al.*, s.code AS sku_code,
               s.description AS sku_description
        FROM asn_lines al
        JOIN skus s ON s.id = al.sku_id
        WHERE al.asn_id = ?
        ORDER BY al.id
      `).all(id);

      const receipt = db.prepare(`
        SELECT * FROM inbound_receipts
        WHERE asn_id = ?
        ORDER BY id DESC
        LIMIT 1
      `).get(id);

      const receiptLines = receipt
        ? db.prepare(`
            SELECT rl.*, s.code AS sku_code,
                   s.description AS sku_description
            FROM inbound_receipt_lines rl
            JOIN skus s ON s.id = rl.sku_id
            WHERE rl.receipt_id = ?
            ORDER BY rl.id
          `).all(receipt.id)
        : [];

      const putawayTasks = receipt
        ? db.prepare(`
            SELECT p.*, s.code AS sku_code,
                   s.description AS sku_description,
                   w.code AS warehouse_code,
                   fl.code AS source_location_code,
                   tl.code AS destination_location_code,
                   a.asn_number
            FROM putaway_tasks p
            JOIN inventory i ON i.id = p.source_inventory_id
            JOIN skus s ON s.id = i.sku_id
            JOIN warehouses w ON w.id = i.warehouse_id
            JOIN locations fl ON fl.id = p.source_location_id
            LEFT JOIN locations tl ON tl.id = p.destination_location_id
            JOIN inbound_receipts r ON r.id = p.receipt_id
            JOIN asns a ON a.id = r.asn_id
            WHERE p.receipt_id = ?
            ORDER BY p.id DESC
          `).all(receipt.id)
        : [];

      return res.json({
        asn,
        lines,
        receipt: receipt || null,
        receiptLines,
        putawayTasks
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        error: error.message
      });
    }
  });

  // ====================================================
  // 6.1 ADD ASN LINE
  // ====================================================

  app.post("/api/asns/:id/lines", (req, res) => {
    try {
      const asnId = Number(req.params.id);
      const skuId = Number(req.body.sku_id);
      const expectedQty = Number(req.body.expected_qty);

      if (!positiveInt(asnId)) throw httpError("Invalid ASN ID");
      if (!positiveInt(skuId)) throw httpError("Valid sku_id is required");
      if (!positiveInt(expectedQty)) {
        throw httpError("expected_qty must be greater than zero");
      }

      const asn = getAsn(asnId);

      if (!asn) throw httpError("ASN not found", 404);
      if (asn.status !== "OPEN") {
        throw httpError("ASN cannot be modified after receiving starts");
      }

      const sku = db.prepare(`
        SELECT * FROM skus WHERE id = ? AND status = 'ACTIVE'
      `).get(skuId);

      if (!sku) throw httpError("Active SKU not found", 404);

      const result = db.prepare(`
        INSERT INTO asn_lines (asn_id, sku_id, expected_qty)
        VALUES (?, ?, ?)
      `).run(asnId, skuId, expectedQty);

      logActivity(
        userId(req),
        "INBOUND",
        "ASN_LINE_ADDED",
        asn.asn_number,
        `SKU ${sku.code}, expected quantity ${expectedQty}`
      );

      return res.status(201).json({
        message: "ASN line added successfully",
        line: db.prepare(`
          SELECT al.*, s.code AS sku_code,
                 s.description AS sku_description
          FROM asn_lines al
          JOIN skus s ON s.id = al.sku_id
          WHERE al.id = ?
        `).get(result.lastInsertRowid)
      });
    } catch (error) {
      const status = error.code === "SQLITE_CONSTRAINT_UNIQUE"
        ? 409 : error.statusCode || 500;

      return res.status(status).json({
        error: status === 409
          ? "This SKU already exists on the ASN"
          : error.message
      });
    }
  });

  // ====================================================
  // 6.2 START INBOUND RECEIVING
  // ====================================================

  app.post("/api/asns/:id/receive", (req, res) => {
    try {
      const asnId = Number(req.params.id);

      if (!positiveInt(asnId)) throw httpError("Invalid ASN ID");

      const asn = getAsn(asnId);

      if (!asn) throw httpError("ASN not found", 404);
      if (asn.status !== "OPEN") {
        throw httpError("ASN is not available for receiving");
      }

      const lines = db.prepare(`
        SELECT * FROM asn_lines WHERE asn_id = ?
      `).all(asnId);

      if (!lines.length) {
        throw httpError("Add at least one SKU line before receiving");
      }

      const receiptNumber = uniqueNumber("RCV");

      const result = db.transaction(() => {
        const receipt = db.prepare(`
          INSERT INTO inbound_receipts
            (receipt_number, asn_id, warehouse_id, received_by)
          VALUES (?, ?, ?, ?)
        `).run(
          receiptNumber,
          asnId,
          asn.warehouse_id,
          userId(req)
        );

        const insertLine = db.prepare(`
          INSERT INTO inbound_receipt_lines
            (receipt_id, asn_line_id, sku_id, expected_qty)
          VALUES (?, ?, ?, ?)
        `);

        for (const line of lines) {
          insertLine.run(
            receipt.lastInsertRowid,
            line.id,
            line.sku_id,
            line.expected_qty
          );
        }

        db.prepare(`
          UPDATE asns SET status = 'RECEIVING' WHERE id = ?
        `).run(asnId);

        logActivity(
          userId(req),
          "INBOUND",
          "RECEIVING_STARTED",
          receiptNumber,
          `Receiving started for ${asn.asn_number}`
        );

        return receipt.lastInsertRowid;
      })();

      return res.status(201).json({
        message: "Inbound receiving started successfully",
        receipt: getReceipt(result),
        lines: db.prepare(`
          SELECT rl.*, s.code AS sku_code,
                 s.description AS sku_description
          FROM inbound_receipt_lines rl
          JOIN skus s ON s.id = rl.sku_id
          WHERE rl.receipt_id = ?
        `).all(result)
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        error: error.message
      });
    }
  });

  // ====================================================
  // GET RECEIPT DETAILS
  // ====================================================

  app.get("/api/inbound-receipts/:id", (req, res) => {
    try {
      const id = Number(req.params.id);

      if (!positiveInt(id)) throw httpError("Invalid receipt ID");

      const receipt = getReceipt(id);
      if (!receipt) throw httpError("Receipt not found", 404);

      const lines = db.prepare(`
        SELECT rl.*, s.code AS sku_code,
               s.description AS sku_description
        FROM inbound_receipt_lines rl
        JOIN skus s ON s.id = rl.sku_id
        WHERE rl.receipt_id = ?
        ORDER BY rl.id
      `).all(id);

      return res.json({ receipt, lines });
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        error: error.message
      });
    }
  });

  // ====================================================
  // 6.2 RECORD RECEIVED QUANTITY
  // ====================================================

  app.post("/api/inbound-receipts/:id/lines/:lineId", (req, res) => {
    try {
      const receiptId = Number(req.params.id);
      const lineId = Number(req.params.lineId);
      const receivedQty = Number(req.body.received_qty);
      const damagedQty = Number(req.body.damaged_qty ?? 0);

      if (!positiveInt(receiptId) || !positiveInt(lineId)) {
        throw httpError("Invalid receipt or line ID");
      }

      if (!wholeNumber(receivedQty)) {
        throw httpError("received_qty must be a non-negative integer");
      }

      if (!wholeNumber(damagedQty) || damagedQty > receivedQty) {
        throw httpError("damaged_qty must be between zero and received_qty");
      }

      const receipt = getReceipt(receiptId);

      if (!receipt) throw httpError("Receipt not found", 404);
      if (receipt.status !== "OPEN") {
        throw httpError("Receipt is already completed");
      }

      const line = getReceiptLine(receiptId, lineId);

      if (!line) throw httpError("Receipt line not found", 404);

      const acceptedQty = receivedQty - damagedQty;

      db.prepare(`
        UPDATE inbound_receipt_lines
        SET received_qty = ?,
            damaged_qty = ?,
            accepted_qty = ?,
            status = 'COUNTED'
        WHERE id = ? AND receipt_id = ?
      `).run(receivedQty, damagedQty, acceptedQty, lineId, receiptId);

      logActivity(
        userId(req),
        "INBOUND",
        "RECEIVING_LINE_COUNTED",
        receipt.receipt_number,
        `SKU ${line.sku_code}: received ${receivedQty}, damaged ${damagedQty}, accepted ${acceptedQty}`
      );

      return res.json({
        message: "Received quantity recorded successfully",
        line: {
          line_id: lineId,
          sku_code: line.sku_code,
          expected_qty: line.expected_qty,
          received_qty: receivedQty,
          damaged_qty: damagedQty,
          accepted_qty: acceptedQty,
          variance: receivedQty - line.expected_qty,
          status: "COUNTED"
        }
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        error: error.message
      });
    }
  });

  // ====================================================
  // 6.2 COMPLETE RECEIVING AND CREATE INVENTORY
  // ====================================================

  app.post("/api/inbound-receipts/:id/complete", (req, res) => {
    try {
      const receiptId = Number(req.params.id);

      if (!positiveInt(receiptId)) {
        throw httpError("Invalid receipt ID");
      }

      const receipt = getReceipt(receiptId);

      if (!receipt) throw httpError("Receipt not found", 404);
      if (receipt.status !== "OPEN") {
        throw httpError("Receipt is already completed");
      }

      const lines = db.prepare(`
        SELECT * FROM inbound_receipt_lines
        WHERE receipt_id = ?
      `).all(receiptId);

      if (!lines.length) throw httpError("No receipt lines found");

      if (lines.some(line => line.received_qty === null)) {
        throw httpError("Record received quantity for every receipt line first");
      }

      const result = db.transaction(() => {
        const receivingLocation = getReceivingLocation(receipt.warehouse_id);

        const insertInventory = db.prepare(`
          INSERT INTO inventory
            (warehouse_id, location_id, sku_id, pallet_id,
             lot_number, quantity, allocated_qty, status)
          VALUES (?, ?, ?, ?, ?, ?, 0, 'AVAILABLE')
        `);

        const insertReceiptInventory = db.prepare(`
          UPDATE inbound_receipt_lines
          SET inventory_id = ?, status = 'RECEIVED'
          WHERE id = ?
        `);

        const insertTask = db.prepare(`
          INSERT INTO putaway_tasks
            (task_number, receipt_id, receipt_line_id,
             source_inventory_id, source_location_id,
             quantity, created_by)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);

        const createdTasks = [];
        const inventoryRecords = [];

        for (const line of lines) {
          const acceptedQty = line.received_qty - line.damaged_qty;

          if (acceptedQty <= 0) {
            insertReceiptInventory.run(null, line.id);
            continue;
          }

          const palletId = `ASN-${receipt.asn_id}-LINE-${line.id}`;
          const lotNumber = `ASN-${receipt.asn_number}`;

          const inventoryResult = insertInventory.run(
            receipt.warehouse_id,
            receivingLocation.id,
            line.sku_id,
            palletId,
            lotNumber,
            acceptedQty
          );

          const inventoryId = Number(inventoryResult.lastInsertRowid);

          insertReceiptInventory.run(inventoryId, line.id);

          insertTransaction(
            inventoryId,
            "INBOUND_RECEIPT",
            acceptedQty,
            receipt.receipt_number,
            userId(req)
          );

          const taskNumber = uniqueNumber("PUT");

          const taskResult = insertTask.run(
            taskNumber,
            receiptId,
            line.id,
            inventoryId,
            receivingLocation.id,
            acceptedQty,
            userId(req)
          );

          createdTasks.push(Number(taskResult.lastInsertRowid));
          inventoryRecords.push(inventoryId);
        }

        db.prepare(`
          UPDATE asn_lines
          SET received_qty = (
            SELECT rl.received_qty
            FROM inbound_receipt_lines rl
            WHERE rl.asn_line_id = asn_lines.id
          ),
          status = 'RECEIVED'
          WHERE asn_id = ?
        `).run(receipt.asn_id);

        db.prepare(`
          UPDATE inbound_receipts
          SET status = 'COMPLETED', completed_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(receiptId);

        db.prepare(`
          UPDATE asns
          SET status = 'RECEIVED', received_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(receipt.asn_id);

        logActivity(
          userId(req),
          "INBOUND",
          "RECEIVING_COMPLETED",
          receipt.receipt_number,
          `Receiving completed. ${createdTasks.length} putaway tasks generated`
        );

        return { createdTasks, inventoryRecords };
      })();

      return res.json({
        message: "Inbound receiving completed successfully",
        receipt: getReceipt(receiptId),
        inventory_created: result.inventoryRecords.length,
        inventory_ids: result.inventoryRecords,
        putaway_tasks_created: result.createdTasks.length,
        putaway_task_ids: result.createdTasks
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        error: error.message
      });
    }
  });

  // ====================================================
  // 6.3 GET PUTAWAY TASKS
  // ====================================================

  app.get("/api/putaway/tasks", (req, res) => {
    try {
      const status = clean(req.query.status).toUpperCase();

      const rows = status
        ? db.prepare(`
            SELECT p.*, s.code AS sku_code,
                   s.description AS sku_description,
                   w.code AS warehouse_code,
                   fl.code AS source_location_code,
                   tl.code AS destination_location_code,
                   a.asn_number
            FROM putaway_tasks p
            JOIN inventory i ON i.id = p.source_inventory_id
            JOIN skus s ON s.id = i.sku_id
            JOIN warehouses w ON w.id = i.warehouse_id
            JOIN locations fl ON fl.id = p.source_location_id
            LEFT JOIN locations tl ON tl.id = p.destination_location_id
            JOIN inbound_receipts r ON r.id = p.receipt_id
            JOIN asns a ON a.id = r.asn_id
            WHERE p.status = ?
            ORDER BY p.id DESC
          `).all(status)
        : db.prepare(`
            SELECT p.*, s.code AS sku_code,
                   s.description AS sku_description,
                   w.code AS warehouse_code,
                   fl.code AS source_location_code,
                   tl.code AS destination_location_code,
                   a.asn_number
            FROM putaway_tasks p
            JOIN inventory i ON i.id = p.source_inventory_id
            JOIN skus s ON s.id = i.sku_id
            JOIN warehouses w ON w.id = i.warehouse_id
            JOIN locations fl ON fl.id = p.source_location_id
            LEFT JOIN locations tl ON tl.id = p.destination_location_id
            JOIN inbound_receipts r ON r.id = p.receipt_id
            JOIN asns a ON a.id = r.asn_id
            ORDER BY p.id DESC
          `).all();

      return res.json({ count: rows.length, tasks: rows });
    } catch (error) {
      return res.status(500).json({ error: error.message });
    }
  });

  // ====================================================
  // 6.3 GET PUTAWAY TASK DETAILS
  // ====================================================

  app.get("/api/putaway/tasks/:id", (req, res) => {
    try {
      const id = Number(req.params.id);

      if (!positiveInt(id)) throw httpError("Invalid task ID");

      const task = getPutawayTask(id);
      if (!task) throw httpError("Putaway task not found", 404);

      return res.json({ task });
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        error: error.message
      });
    }
  });

  // ====================================================
  // 6.3 ASSIGN PUTAWAY DESTINATION
  // ====================================================

  app.post("/api/putaway/tasks/:id/assign", (req, res) => {
    try {
      const taskId = Number(req.params.id);
      const destinationId = Number(req.body.destination_location_id);

      if (!positiveInt(taskId)) throw httpError("Invalid task ID");
      if (!positiveInt(destinationId)) {
        throw httpError("Valid destination_location_id is required");
      }

      const task = getPutawayTask(taskId);

      if (!task) throw httpError("Putaway task not found", 404);
      if (task.status !== "PENDING") {
        throw httpError("Only pending putaway tasks can be assigned");
      }

      const source = getInventory(task.source_inventory_id);

      const destination = db.prepare(`
        SELECT * FROM locations
        WHERE id = ? AND warehouse_id = ? AND status = 'ACTIVE'
      `).get(destinationId, source.warehouse_id);

      if (!destination) {
        throw httpError("Active destination location not found in the same warehouse", 404);
      }

      if (destination.id === task.source_location_id) {
        throw httpError("Destination must differ from receiving location");
      }

      if (destination.type === "RECEIVING") {
        throw httpError("Choose a storage or picking location, not a receiving location");
      }

      if (destination.capacity > 0) {
        const occupied = db.prepare(`
          SELECT COALESCE(SUM(quantity), 0) AS total
          FROM inventory
          WHERE location_id = ?
        `).get(destinationId).total;

        if (occupied + task.quantity > destination.capacity) {
          throw httpError("Destination location capacity would be exceeded");
        }
      }

      db.prepare(`
        UPDATE putaway_tasks
        SET destination_location_id = ?,
            assigned_to = ?,
            status = 'ASSIGNED'
        WHERE id = ? AND status = 'PENDING'
      `).run(destinationId, userId(req), taskId);

      logActivity(
        userId(req),
        "INBOUND",
        "PUTAWAY_ASSIGNED",
        task.task_number,
        `Destination location ${destination.code}`
      );

      return res.json({
        message: "Putaway task assigned successfully",
        task: getPutawayTask(taskId)
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        error: error.message
      });
    }
  });

  // ====================================================
  // 6.4 COMPLETE PUTAWAY AND MOVE INVENTORY
  // ====================================================

  app.post("/api/putaway/tasks/:id/complete", (req, res) => {
    try {
      const taskId = Number(req.params.id);

      if (!positiveInt(taskId)) throw httpError("Invalid task ID");

      const task = getPutawayTask(taskId);

      if (!task) throw httpError("Putaway task not found", 404);
      if (task.status !== "ASSIGNED") {
        throw httpError("Task must be assigned before completion");
      }

      const result = db.transaction(() => {
        const source = getInventory(task.source_inventory_id);

        if (!source) throw httpError("Source inventory not found", 404);

        if (source.quantity < task.quantity ||
            source.quantity - source.allocated_qty < task.quantity) {
          throw httpError("Insufficient available stock at receiving location");
        }

        const destination = db.prepare(`
          SELECT * FROM locations
          WHERE id = ? AND warehouse_id = ? AND status = 'ACTIVE'
        `).get(task.destination_location_id, source.warehouse_id);

        if (!destination) {
          throw httpError("Destination location is no longer active");
        }

        if (destination.capacity > 0) {
          const occupied = db.prepare(`
            SELECT COALESCE(SUM(quantity), 0) AS total
            FROM inventory
            WHERE location_id = ?
          `).get(destination.id).total;

          if (occupied + task.quantity > destination.capacity) {
            throw httpError("Destination location capacity would be exceeded");
          }
        }

        const destinationInventory = db.prepare(`
          SELECT * FROM inventory
          WHERE warehouse_id = ?
            AND location_id = ?
            AND sku_id = ?
            AND COALESCE(pallet_id, '') = ?
            AND COALESCE(lot_number, '') = ?
          LIMIT 1
        `).get(
          source.warehouse_id,
          destination.id,
          source.sku_id,
          source.pallet_id || "",
          source.lot_number || ""
        );

        db.prepare(`
          UPDATE inventory
          SET quantity = quantity - ?,
              status = CASE WHEN quantity - ? = 0 THEN 'EMPTY' ELSE status END,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND quantity >= ?
        `).run(task.quantity, task.quantity, source.id, task.quantity);

        let destinationInventoryId;

        if (destinationInventory) {
          db.prepare(`
            UPDATE inventory
            SET quantity = quantity + ?,
                status = 'AVAILABLE',
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
          `).run(task.quantity, destinationInventory.id);

          destinationInventoryId = destinationInventory.id;
        } else {
          const inserted = db.prepare(`
            INSERT INTO inventory
              (warehouse_id, location_id, sku_id, pallet_id,
               lot_number, quantity, allocated_qty, status)
            VALUES (?, ?, ?, ?, ?, ?, 0, 'AVAILABLE')
          `).run(
            source.warehouse_id,
            destination.id,
            source.sku_id,
            source.pallet_id,
            source.lot_number,
            task.quantity
          );

          destinationInventoryId = Number(inserted.lastInsertRowid);
        }

        insertTransaction(
          source.id,
          "PUTAWAY",
          -task.quantity,
          task.task_number,
          userId(req)
        );

        insertTransaction(
          destinationInventoryId,
          "PUTAWAY",
          task.quantity,
          task.task_number,
          userId(req)
        );

        db.prepare(`
          UPDATE putaway_tasks
          SET moved_qty = quantity,
              status = 'COMPLETED',
              completed_by = ?,
              completed_at = CURRENT_TIMESTAMP
          WHERE id = ? AND status = 'ASSIGNED'
        `).run(userId(req), taskId);

        logActivity(
          userId(req),
          "INBOUND",
          "PUTAWAY_COMPLETED",
          task.task_number,
          `Moved ${task.quantity} units from ${task.source_location_code} to ${destination.code}`
        );

        return {
          source_inventory_id: source.id,
          destination_inventory_id: destinationInventoryId,
          destination_location: destination.code,
          quantity_moved: task.quantity
        };
      })();

      return res.json({
        message: "Putaway completed successfully",
        task: getPutawayTask(taskId),
        movement: result
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        error: error.message
      });
    }
  });

  // ====================================================
  // 6.5 INBOUND SUMMARY REPORT
  // ====================================================

  app.get("/api/reports/inbound-summary", (req, res) => {
    try {
      const asnSummary = db.prepare(`
        SELECT
          COUNT(*) AS total_asns,
          SUM(CASE WHEN status = 'OPEN' THEN 1 ELSE 0 END) AS open_asns,
          SUM(CASE WHEN status = 'RECEIVING' THEN 1 ELSE 0 END) AS receiving_asns,
          SUM(CASE WHEN status = 'RECEIVED' THEN 1 ELSE 0 END) AS received_asns
        FROM asns
      `).get();

      const receiptSummary = db.prepare(`
        SELECT
          COUNT(*) AS total_receipts,
          SUM(CASE WHEN status = 'OPEN' THEN 1 ELSE 0 END) AS open_receipts,
          SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END) AS completed_receipts
        FROM inbound_receipts
      `).get();

      const putawaySummary = db.prepare(`
        SELECT
          COUNT(*) AS total_tasks,
          SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END) AS pending_tasks,
          SUM(CASE WHEN status = 'ASSIGNED' THEN 1 ELSE 0 END) AS assigned_tasks,
          SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END) AS completed_tasks,
          COALESCE(SUM(quantity), 0) AS total_task_units,
          COALESCE(SUM(moved_qty), 0) AS total_moved_units
        FROM putaway_tasks
      `).get();

      const quantitySummary = db.prepare(`
        SELECT
          COALESCE(SUM(expected_qty), 0) AS expected_units,
          COALESCE(SUM(received_qty), 0) AS received_units,
          COALESCE(SUM(damaged_qty), 0) AS damaged_units,
          COALESCE(SUM(accepted_qty), 0) AS accepted_units
        FROM inbound_receipt_lines
      `).get();

      return res.json({
        asns: asnSummary,
        receipts: receiptSummary,
        putaway: putawaySummary,
        quantities: quantitySummary
      });
    } catch (error) {
      return res.status(500).json({ error: error.message });
    }
  });

  console.log("Phase 6 inbound and putaway routes registered successfully");
}
