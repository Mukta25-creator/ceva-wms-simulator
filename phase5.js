// ======================================================
// PHASE 5: ADVANCED INVENTORY & WAREHOUSE OPERATIONS
// ======================================================

export function registerPhase5Routes(app, db) {
  const clean = (value) => String(value ?? "").trim();

  const positiveInt = (value) =>
    Number.isInteger(Number(value)) && Number(value) > 0;

  const wholeNumber = (value) =>
    Number.isInteger(Number(value)) && Number(value) >= 0;

  const httpError = (message, statusCode = 400) =>
    Object.assign(new Error(message), { statusCode });

  // Unique document numbers (timestamp + 3 random digits) so two records
  // created in the same millisecond cannot collide.
  const uniqueNumber = (prefix) =>
    `${prefix}-${Date.now()}${Math.floor(100 + Math.random() * 900)}`;

  // ====================================================
  // PHASE 5 DATABASE TABLES
  // ====================================================

  db.exec(`
    CREATE TABLE IF NOT EXISTS inventory_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transfer_number TEXT NOT NULL UNIQUE,
      source_inventory_id INTEGER NOT NULL REFERENCES inventory(id),
      destination_inventory_id INTEGER NOT NULL REFERENCES inventory(id),
      from_location_id INTEGER NOT NULL REFERENCES locations(id),
      to_location_id INTEGER NOT NULL REFERENCES locations(id),
      sku_id INTEGER NOT NULL REFERENCES skus(id),
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      reference TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'COMPLETED',
      performed_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS replenishment_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_number TEXT NOT NULL UNIQUE,
      source_inventory_id INTEGER NOT NULL REFERENCES inventory(id),
      destination_location_id INTEGER NOT NULL REFERENCES locations(id),
      requested_qty INTEGER NOT NULL CHECK(requested_qty > 0),
      moved_qty INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'PENDING',
      reference TEXT DEFAULT '',
      created_by INTEGER REFERENCES users(id),
      completed_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS cycle_counts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      count_number TEXT NOT NULL UNIQUE,
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      location_id INTEGER REFERENCES locations(id),
      status TEXT NOT NULL DEFAULT 'OPEN',
      created_by INTEGER REFERENCES users(id),
      completed_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS cycle_count_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cycle_count_id INTEGER NOT NULL REFERENCES cycle_counts(id),
      inventory_id INTEGER NOT NULL REFERENCES inventory(id),
      expected_qty INTEGER NOT NULL,
      counted_qty INTEGER,
      variance INTEGER,
      status TEXT NOT NULL DEFAULT 'PENDING',
      UNIQUE(cycle_count_id, inventory_id)
    );

    CREATE TABLE IF NOT EXISTS stock_adjustments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      adjustment_number TEXT NOT NULL UNIQUE,
      inventory_id INTEGER NOT NULL REFERENCES inventory(id),
      quantity_change INTEGER NOT NULL CHECK(quantity_change <> 0),
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      requested_by INTEGER REFERENCES users(id),
      approved_by INTEGER REFERENCES users(id),
      requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      decided_at TEXT,
      decision_note TEXT DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_transfers_created
      ON inventory_transfers(created_at);

    CREATE INDEX IF NOT EXISTS idx_replenishment_status
      ON replenishment_tasks(status);

    CREATE INDEX IF NOT EXISTS idx_cycle_counts_warehouse
      ON cycle_counts(warehouse_id, status);

    CREATE INDEX IF NOT EXISTS idx_stock_adjustments_status
      ON stock_adjustments(status);
  `);

  // ====================================================
  // COMMON ACTIVITY LOG FUNCTION
  // ====================================================

  function logActivity(userId, module, action, reference, details) {
    db.prepare(`
      INSERT INTO activity_logs
        (user_id, module, action, reference, details)
      VALUES (?, ?, ?, ?, ?)
    `).run(userId, module, action, reference, details);
  }

  // ====================================================
  // INVENTORY TRANSACTION FUNCTION
  // ====================================================

  function insertInventoryTransaction(
    inventoryId,
    transactionType,
    quantityChange,
    reference,
    userId
  ) {
    db.prepare(`
      INSERT INTO inventory_transactions
        (inventory_id, transaction_type, quantity_change, reference, performed_by)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      inventoryId,
      transactionType,
      quantityChange,
      reference,
      userId
    );
  }

  // ====================================================
  // GET INVENTORY RECORD
  // ====================================================

  function getInventoryRecord(inventoryId) {
    return db.prepare(`
      SELECT
        i.*,
        l.code AS location_code,
        l.capacity AS location_capacity,
        l.status AS location_status,
        w.code AS warehouse_code,
        s.code AS sku_code,
        s.description AS sku_description
      FROM inventory i
      JOIN locations l ON l.id = i.location_id
      JOIN warehouses w ON w.id = i.warehouse_id
      JOIN skus s ON s.id = i.sku_id
      WHERE i.id = ?
    `).get(inventoryId);
  }

  // ====================================================
  // MOVE AVAILABLE STOCK HELPER
  // ====================================================

  function moveAvailableStock({
    sourceInventoryId,
    destinationLocationId,
    quantity,
    reference,
    userId,
    transferType = "LOCATION_TRANSFER"
  }) {
    const source = getInventoryRecord(sourceInventoryId);

    if (!source) {
      throw httpError("Source inventory record not found", 404);
    }

    const destination = db.prepare(`
      SELECT l.*, w.code AS warehouse_code
      FROM locations l
      JOIN warehouses w ON w.id = l.warehouse_id
      WHERE l.id = ?
    `).get(destinationLocationId);

    if (!destination) {
      throw httpError("Destination location not found", 404);
    }

    if (destination.status !== "ACTIVE") {
      throw httpError("Destination location is not ACTIVE", 409);
    }

    if (
      Number(source.warehouse_id) !==
      Number(destination.warehouse_id)
    ) {
      throw httpError(
        "Transfers must remain within the same warehouse",
        409
      );
    }

    if (Number(source.location_id) === Number(destination.id)) {
      throw httpError(
        "Source and destination locations must be different",
        400
      );
    }

    const availableQty =
      Number(source.quantity) - Number(source.allocated_qty);

    if (availableQty < quantity) {
      throw httpError(
        `Insufficient unallocated stock. Available: ${availableQty}, requested: ${quantity}`,
        409
      );
    }

    const destinationUsedCapacity = db.prepare(`
      SELECT COALESCE(SUM(quantity), 0) AS used_capacity
      FROM inventory
      WHERE location_id = ?
    `).get(destination.id).used_capacity;

    if (
      Number(destination.capacity) > 0 &&
      Number(destinationUsedCapacity) + quantity >
      Number(destination.capacity)
    ) {
      throw httpError(
        `Destination capacity exceeded. Capacity: ${destination.capacity}, currently used: ${destinationUsedCapacity}, requested: ${quantity}`,
        409
      );
    }

    const destinationInventory = db.prepare(`
      SELECT *
      FROM inventory
      WHERE warehouse_id = ?
        AND location_id = ?
        AND sku_id = ?
        AND pallet_id IS ?
        AND lot_number IS ?
        AND status = 'AVAILABLE'
      ORDER BY id
      LIMIT 1
    `).get(
      source.warehouse_id,
      destination.id,
      source.sku_id,
      source.pallet_id,
      source.lot_number
    );

    const sourceUpdate = db.prepare(`
      UPDATE inventory
      SET quantity = quantity - ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
        AND quantity - allocated_qty >= ?
    `).run(quantity, source.id, quantity);

    if (sourceUpdate.changes !== 1) {
      throw httpError(
        "Source inventory changed or has insufficient available stock",
        409
      );
    }

    let destinationInventoryId;

    if (destinationInventory) {
      db.prepare(`
        UPDATE inventory
        SET quantity = quantity + ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(quantity, destinationInventory.id);

      destinationInventoryId = destinationInventory.id;
    } else {
      const insertResult = db.prepare(`
        INSERT INTO inventory
          (
            warehouse_id,
            location_id,
            sku_id,
            pallet_id,
            lot_number,
            quantity,
            allocated_qty,
            status
          )
        VALUES (?, ?, ?, ?, ?, ?, 0, 'AVAILABLE')
      `).run(
        source.warehouse_id,
        destination.id,
        source.sku_id,
        source.pallet_id,
        source.lot_number,
        quantity
      );

      destinationInventoryId = Number(insertResult.lastInsertRowid);
    }

    insertInventoryTransaction(
      source.id,
      `${transferType}_OUT`,
      -quantity,
      reference,
      userId
    );

    insertInventoryTransaction(
      destinationInventoryId,
      `${transferType}_IN`,
      quantity,
      reference,
      userId
    );

    return {
      source_inventory_id: source.id,
      destination_inventory_id: destinationInventoryId,
      from_location_id: source.location_id,
      from_location_code: source.location_code,
      to_location_id: destination.id,
      to_location_code: destination.code,
      sku_id: source.sku_id,
      sku_code: source.sku_code,
      quantity
    };
  }


  // ======================================================
  // PHASE 5.1: LOCATION TRANSFERS
  // ======================================================

  // CREATE INVENTORY TRANSFER
  app.post("/api/inventory/transfers", (req, res) => {
    try {
      const sourceInventoryId = Number(req.body.source_inventory_id);
      const destinationLocationId = Number(req.body.destination_location_id);
      const quantity = Number(req.body.quantity);
      const reference = clean(req.body.reference);

      if (
        !positiveInt(sourceInventoryId) ||
        !positiveInt(destinationLocationId) ||
        !positiveInt(quantity)
      ) {
        throw httpError(
          "Valid source_inventory_id, destination_location_id and quantity are required"
        );
      }

      const createTransfer = db.transaction(() => {
        const transferNumber = uniqueNumber("TRF");

        const movement = moveAvailableStock({
          sourceInventoryId,
          destinationLocationId,
          quantity,
          reference: reference || transferNumber,
          userId: req.user.id,
          transferType: "LOCATION_TRANSFER"
        });

        const result = db.prepare(`
          INSERT INTO inventory_transfers (
            transfer_number,
            source_inventory_id,
            destination_inventory_id,
            from_location_id,
            to_location_id,
            sku_id,
            quantity,
            reference,
            status,
            performed_by
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?)
        `).run(
          transferNumber,
          movement.source_inventory_id,
          movement.destination_inventory_id,
          movement.from_location_id,
          movement.to_location_id,
          movement.sku_id,
          quantity,
          reference,
          req.user.id
        );

        logActivity(
          req.user.id,
          "INVENTORY",
          "LOCATION_TRANSFER",
          transferNumber,
          `Transferred ${quantity} units from ${movement.from_location_code} to ${movement.to_location_code}`
        );

        return {
          id: Number(result.lastInsertRowid),
          transfer_number: transferNumber,
          ...movement,
          reference,
          status: "COMPLETED"
        };
      });

      const transfer = createTransfer();

      res.status(201).json({
        message: "Inventory transferred successfully",
        transfer
      });

    } catch (error) {
      res.status(error.statusCode || 500).json({
        message: error.message || "Failed to transfer inventory"
      });
    }
  });


  // LIST INVENTORY TRANSFERS
  app.get("/api/inventory/transfers", (req, res) => {
    try {
      const transfers = db.prepare(`
        SELECT
          t.*,
          s.code AS sku_code,
          s.description AS sku_description,
          fl.code AS from_location_code,
          tl.code AS to_location_code,
          w.code AS warehouse_code,
          u.name AS performed_by_name
        FROM inventory_transfers t
        JOIN skus s ON s.id = t.sku_id
        JOIN locations fl ON fl.id = t.from_location_id
        JOIN locations tl ON tl.id = t.to_location_id
        JOIN warehouses w ON w.id = fl.warehouse_id
        LEFT JOIN users u ON u.id = t.performed_by
        ORDER BY t.id DESC
      `).all();

      res.json({
        count: transfers.length,
        transfers
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });


  // GET SINGLE INVENTORY TRANSFER
  app.get("/api/inventory/transfers/:id", (req, res) => {
    try {
      const transferId = Number(req.params.id);

      if (!positiveInt(transferId)) {
        throw httpError("Invalid transfer ID");
      }

      const transfer = db.prepare(`
        SELECT
          t.*,
          s.code AS sku_code,
          s.description AS sku_description,
          fl.code AS from_location_code,
          tl.code AS to_location_code,
          w.code AS warehouse_code,
          u.name AS performed_by_name
        FROM inventory_transfers t
        JOIN skus s ON s.id = t.sku_id
        JOIN locations fl ON fl.id = t.from_location_id
        JOIN locations tl ON tl.id = t.to_location_id
        JOIN warehouses w ON w.id = fl.warehouse_id
        LEFT JOIN users u ON u.id = t.performed_by
        WHERE t.id = ?
      `).get(transferId);

      if (!transfer) {
        throw httpError("Transfer not found", 404);
      }

      res.json({ transfer });

    } catch (error) {
      res.status(error.statusCode || 500).json({
        message: error.message
      });
    }
  });


  // ======================================================
  // PHASE 5.2: REPLENISHMENT MANAGEMENT
  // ======================================================

  // CREATE REPLENISHMENT TASK
  app.post("/api/replenishments", (req, res) => {
    try {
      const sourceInventoryId = Number(req.body.source_inventory_id);
      const destinationLocationId = Number(req.body.destination_location_id);
      const requestedQty = Number(req.body.requested_qty);
      const reference = clean(req.body.reference);

      if (
        !positiveInt(sourceInventoryId) ||
        !positiveInt(destinationLocationId) ||
        !positiveInt(requestedQty)
      ) {
        throw httpError(
          "Valid source_inventory_id, destination_location_id and requested_qty are required"
        );
      }

      const source = getInventoryRecord(sourceInventoryId);

      if (!source) {
        throw httpError("Source inventory not found", 404);
      }

      const destination = db.prepare(`
        SELECT *
        FROM locations
        WHERE id = ?
      `).get(destinationLocationId);

      if (!destination) {
        throw httpError("Destination location not found", 404);
      }

      if (Number(source.warehouse_id) !== Number(destination.warehouse_id)) {
        throw httpError(
          "Replenishment must remain within the same warehouse",
          409
        );
      }

      if (Number(source.location_id) === destinationLocationId) {
        throw httpError(
          "Source and destination locations must be different"
        );
      }

      const availableQty =
        Number(source.quantity) - Number(source.allocated_qty);

      if (requestedQty > availableQty) {
        throw httpError(
          `Insufficient available stock. Available quantity: ${availableQty}`,
          409
        );
      }

      const taskNumber = uniqueNumber("RPL");

      const result = db.prepare(`
        INSERT INTO replenishment_tasks (
          task_number,
          source_inventory_id,
          destination_location_id,
          requested_qty,
          moved_qty,
          status,
          reference,
          created_by
        )
        VALUES (?, ?, ?, ?, 0, 'PENDING', ?, ?)
      `).run(
        taskNumber,
        sourceInventoryId,
        destinationLocationId,
        requestedQty,
        reference,
        req.user.id
      );

      logActivity(
        req.user.id,
        "REPLENISHMENT",
        "TASK_CREATED",
        taskNumber,
        `Created replenishment task for ${requestedQty} units`
      );

      res.status(201).json({
        message: "Replenishment task created successfully",
        task: {
          id: Number(result.lastInsertRowid),
          task_number: taskNumber,
          source_inventory_id: sourceInventoryId,
          destination_location_id: destinationLocationId,
          requested_qty: requestedQty,
          moved_qty: 0,
          status: "PENDING"
        }
      });

    } catch (error) {
      res.status(error.statusCode || 500).json({
        message: error.message
      });
    }
  });


  // LIST REPLENISHMENT TASKS
  app.get("/api/replenishments", (req, res) => {
    try {
      const tasks = db.prepare(`
        SELECT
          r.*,
          i.sku_id,
          s.code AS sku_code,
          s.description AS sku_description,
          sl.code AS source_location_code,
          dl.code AS destination_location_code,
          u.name AS created_by_name
        FROM replenishment_tasks r
        JOIN inventory i ON i.id = r.source_inventory_id
        JOIN skus s ON s.id = i.sku_id
        JOIN locations sl ON sl.id = i.location_id
        JOIN locations dl ON dl.id = r.destination_location_id
        LEFT JOIN users u ON u.id = r.created_by
        ORDER BY r.id DESC
      `).all();

      res.json({
        count: tasks.length,
        tasks
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });


  // GET SINGLE REPLENISHMENT TASK
  app.get("/api/replenishments/:id", (req, res) => {
    try {
      const taskId = Number(req.params.id);

      if (!positiveInt(taskId)) {
        throw httpError("Invalid replenishment task ID");
      }

      const task = db.prepare(`
        SELECT
          r.*,
          i.sku_id,
          s.code AS sku_code,
          s.description AS sku_description,
          sl.code AS source_location_code,
          dl.code AS destination_location_code
        FROM replenishment_tasks r
        JOIN inventory i ON i.id = r.source_inventory_id
        JOIN skus s ON s.id = i.sku_id
        JOIN locations sl ON sl.id = i.location_id
        JOIN locations dl ON dl.id = r.destination_location_id
        WHERE r.id = ?
      `).get(taskId);

      if (!task) {
        throw httpError("Replenishment task not found", 404);
      }

      res.json({ task });

    } catch (error) {
      res.status(error.statusCode || 500).json({
        message: error.message
      });
    }
  });


  // COMPLETE REPLENISHMENT TASK
  app.post("/api/replenishments/:id/complete", (req, res) => {
    try {
      const taskId = Number(req.params.id);

      if (!positiveInt(taskId)) {
        throw httpError("Invalid replenishment task ID");
      }

      const completeTask = db.transaction(() => {
        const task = db.prepare(`
          SELECT *
          FROM replenishment_tasks
          WHERE id = ?
        `).get(taskId);

        if (!task) {
          throw httpError("Replenishment task not found", 404);
        }

        if (task.status !== "PENDING") {
          throw httpError(
            `Cannot complete task with status ${task.status}`,
            409
          );
        }

        const movedQty =
          req.body.moved_qty === undefined
            ? Number(task.requested_qty)
            : Number(req.body.moved_qty);

        if (!positiveInt(movedQty)) {
          throw httpError("moved_qty must be a positive whole number");
        }

        if (movedQty > Number(task.requested_qty)) {
          throw httpError(
            "Moved quantity cannot exceed requested quantity"
          );
        }

        const movement = moveAvailableStock({
          sourceInventoryId: task.source_inventory_id,
          destinationLocationId: task.destination_location_id,
          quantity: movedQty,
          reference: task.task_number,
          userId: req.user.id,
          transferType: "REPLENISHMENT"
        });

        db.prepare(`
          UPDATE replenishment_tasks
          SET moved_qty = ?,
              status = 'COMPLETED',
              completed_by = ?,
              completed_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(movedQty, req.user.id, taskId);

        logActivity(
          req.user.id,
          "REPLENISHMENT",
          "TASK_COMPLETED",
          task.task_number,
          `Moved ${movedQty} units to destination location`
        );

        return { task_number: task.task_number, movedQty, movement };
      });

      const result = completeTask();

      res.json({
        message: "Replenishment completed successfully",
        ...result,
        status: "COMPLETED"
      });

    } catch (error) {
      res.status(error.statusCode || 500).json({
        message: error.message
      });
    }
  });


  // CANCEL REPLENISHMENT TASK
  app.post("/api/replenishments/:id/cancel", (req, res) => {
    try {
      const taskId = Number(req.params.id);

      if (!positiveInt(taskId)) {
        throw httpError("Invalid replenishment task ID");
      }

      const cancelTask = db.transaction(() => {
        const task = db.prepare(`
          SELECT *
          FROM replenishment_tasks
          WHERE id = ?
        `).get(taskId);

        if (!task) {
          throw httpError("Replenishment task not found", 404);
        }

        if (task.status !== "PENDING") {
          throw httpError(
            "Only PENDING replenishment tasks can be cancelled",
            409
          );
        }

        db.prepare(`
          UPDATE replenishment_tasks
          SET status = 'CANCELLED'
          WHERE id = ?
        `).run(taskId);

        logActivity(
          req.user.id,
          "REPLENISHMENT",
          "TASK_CANCELLED",
          task.task_number,
          "Replenishment task cancelled"
        );

        return task.task_number;
      });

      const taskNumber = cancelTask();

      res.json({
        message: "Replenishment task cancelled successfully",
        task_number: taskNumber,
        status: "CANCELLED"
      });

    } catch (error) {
      res.status(error.statusCode || 500).json({
        message: error.message
      });
    }
  });


  // ======================================================
  // PHASE 5.3: CYCLE COUNT MANAGEMENT
  // ======================================================

  // CREATE CYCLE COUNT
  app.post("/api/cycle-counts", (req, res) => {
    try {
      const warehouseId = Number(req.body.warehouse_id);
      const locationId =
        req.body.location_id === undefined ||
        req.body.location_id === null ||
        req.body.location_id === ""
          ? null
          : Number(req.body.location_id);

      if (!positiveInt(warehouseId)) {
        throw httpError("Valid warehouse_id is required");
      }

      const warehouse = db.prepare(`
        SELECT *
        FROM warehouses
        WHERE id = ?
      `).get(warehouseId);

      if (!warehouse) {
        throw httpError("Warehouse not found", 404);
      }

      if (locationId !== null) {
        if (!positiveInt(locationId)) {
          throw httpError("Invalid location_id");
        }

        const location = db.prepare(`
          SELECT *
          FROM locations
          WHERE id = ? AND warehouse_id = ?
        `).get(locationId, warehouseId);

        if (!location) {
          throw httpError(
            "Location does not belong to the selected warehouse",
            404
          );
        }
      }

      const createCount = db.transaction(() => {
        const countNumber = uniqueNumber("CC");

        const countResult = db.prepare(`
          INSERT INTO cycle_counts (
            count_number,
            warehouse_id,
            location_id,
            status,
            created_by
          )
          VALUES (?, ?, ?, 'OPEN', ?)
        `).run(
          countNumber,
          warehouseId,
          locationId,
          req.user.id
        );

        const countId = Number(countResult.lastInsertRowid);

        let inventoryRecords;

        if (locationId !== null) {
          inventoryRecords = db.prepare(`
            SELECT id, quantity
            FROM inventory
            WHERE warehouse_id = ?
              AND location_id = ?
              AND quantity > 0
          `).all(warehouseId, locationId);
        } else {
          inventoryRecords = db.prepare(`
            SELECT id, quantity
            FROM inventory
            WHERE warehouse_id = ?
              AND quantity > 0
          `).all(warehouseId);
        }

        const insertLine = db.prepare(`
          INSERT INTO cycle_count_lines (
            cycle_count_id,
            inventory_id,
            expected_qty,
            status
          )
          VALUES (?, ?, ?, 'PENDING')
        `);

        for (const item of inventoryRecords) {
          insertLine.run(
            countId,
            item.id,
            item.quantity
          );
        }

        logActivity(
          req.user.id,
          "CYCLE_COUNT",
          "COUNT_CREATED",
          countNumber,
          `Created cycle count with ${inventoryRecords.length} inventory records`
        );

        return {
          id: countId,
          count_number: countNumber,
          warehouse_id: warehouseId,
          location_id: locationId,
          total_lines: inventoryRecords.length,
          status: "OPEN"
        };
      });

      const count = createCount();

      res.status(201).json({
        message: "Cycle count created successfully",
        cycle_count: count
      });

    } catch (error) {
      res.status(error.statusCode || 500).json({
        message: error.message
      });
    }
  });


  // LIST CYCLE COUNTS
  app.get("/api/cycle-counts", (req, res) => {
    try {
      const counts = db.prepare(`
        SELECT
          c.*,
          w.code AS warehouse_code,
          l.code AS location_code,
          u.name AS created_by_name,
          (
            SELECT COUNT(*)
            FROM cycle_count_lines cl
            WHERE cl.cycle_count_id = c.id
          ) AS total_lines,
          (
            SELECT COUNT(*)
            FROM cycle_count_lines cl
            WHERE cl.cycle_count_id = c.id
              AND cl.counted_qty IS NOT NULL
          ) AS counted_lines
        FROM cycle_counts c
        JOIN warehouses w ON w.id = c.warehouse_id
        LEFT JOIN locations l ON l.id = c.location_id
        LEFT JOIN users u ON u.id = c.created_by
        ORDER BY c.id DESC
      `).all();

      res.json({
        count: counts.length,
        cycle_counts: counts
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });


  // GET CYCLE COUNT DETAILS
  app.get("/api/cycle-counts/:id", (req, res) => {
    try {
      const countId = Number(req.params.id);

      if (!positiveInt(countId)) {
        throw httpError("Invalid cycle count ID");
      }

      const cycleCount = db.prepare(`
        SELECT
          c.*,
          w.code AS warehouse_code,
          l.code AS location_code
        FROM cycle_counts c
        JOIN warehouses w ON w.id = c.warehouse_id
        LEFT JOIN locations l ON l.id = c.location_id
        WHERE c.id = ?
      `).get(countId);

      if (!cycleCount) {
        throw httpError("Cycle count not found", 404);
      }

      const lines = db.prepare(`
        SELECT
          cl.*,
          i.sku_id,
          i.location_id,
          i.pallet_id,
          i.lot_number,
          s.code AS sku_code,
          s.description AS sku_description,
          l.code AS location_code
        FROM cycle_count_lines cl
        JOIN inventory i ON i.id = cl.inventory_id
        JOIN skus s ON s.id = i.sku_id
        JOIN locations l ON l.id = i.location_id
        WHERE cl.cycle_count_id = ?
        ORDER BY cl.id
      `).all(countId);

      res.json({
        cycle_count: cycleCount,
        lines
      });

    } catch (error) {
      res.status(error.statusCode || 500).json({
        message: error.message
      });
    }
  });


  // RECORD PHYSICAL COUNT
  app.post(
    "/api/cycle-counts/:id/lines/:lineId/count",
    (req, res) => {
      try {
        const countId = Number(req.params.id);
        const lineId = Number(req.params.lineId);
        const countedQty = Number(req.body.counted_qty);

        if (!positiveInt(countId) || !positiveInt(lineId)) {
          throw httpError("Invalid cycle count or line ID");
        }

        if (!wholeNumber(countedQty)) {
          throw httpError(
            "counted_qty must be a non-negative whole number"
          );
        }

        const recordCount = db.transaction(() => {
          const cycleCount = db.prepare(`
            SELECT *
            FROM cycle_counts
            WHERE id = ?
          `).get(countId);

          if (!cycleCount) {
            throw httpError("Cycle count not found", 404);
          }

          if (cycleCount.status !== "OPEN") {
            throw httpError(
              "Only OPEN cycle counts can be updated",
              409
            );
          }

          const line = db.prepare(`
            SELECT *
            FROM cycle_count_lines
            WHERE id = ? AND cycle_count_id = ?
          `).get(lineId, countId);

          if (!line) {
            throw httpError("Cycle count line not found", 404);
          }

          const variance =
            countedQty - Number(line.expected_qty);

          db.prepare(`
            UPDATE cycle_count_lines
            SET counted_qty = ?,
                variance = ?,
                status = 'COUNTED'
            WHERE id = ?
          `).run(countedQty, variance, lineId);

          logActivity(
            req.user.id,
            "CYCLE_COUNT",
            "PHYSICAL_COUNT_RECORDED",
            cycleCount.count_number,
            `Inventory ${line.inventory_id}: counted ${countedQty}, variance ${variance}`
          );

          return {
            line_id: lineId,
            inventory_id: line.inventory_id,
            expected_qty: line.expected_qty,
            counted_qty: countedQty,
            variance,
            status: "COUNTED"
          };
        });

        const result = recordCount();

        res.json({
          message: "Physical count recorded successfully",
          line: result
        });

      } catch (error) {
        res.status(error.statusCode || 500).json({
          message: error.message
        });
      }
    }
  );


  // COMPLETE AND RECONCILE CYCLE COUNT
  app.post("/api/cycle-counts/:id/complete", (req, res) => {
    try {
      const countId = Number(req.params.id);

      if (!positiveInt(countId)) {
        throw httpError("Invalid cycle count ID");
      }

      const completeCount = db.transaction(() => {
        const cycleCount = db.prepare(`
          SELECT *
          FROM cycle_counts
          WHERE id = ?
        `).get(countId);

        if (!cycleCount) {
          throw httpError("Cycle count not found", 404);
        }

        if (cycleCount.status !== "OPEN") {
          throw httpError(
            "Only OPEN cycle counts can be completed",
            409
          );
        }

        const lines = db.prepare(`
          SELECT *
          FROM cycle_count_lines
          WHERE cycle_count_id = ?
        `).all(countId);

        if (lines.length === 0) {
          throw httpError(
            "Cycle count has no inventory lines",
            409
          );
        }

        const uncounted = lines.filter(
          (line) => line.counted_qty === null
        );

        if (uncounted.length > 0) {
          throw httpError(
            `${uncounted.length} inventory lines are not counted`,
            409
          );
        }

        const updateInventory = db.prepare(`
          UPDATE inventory
          SET quantity = ?,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
            AND allocated_qty <= ?
        `);

        const updateLine = db.prepare(`
          UPDATE cycle_count_lines
          SET status = 'RECONCILED'
          WHERE id = ?
        `);

        let adjustedLines = 0;

        for (const line of lines) {
          const inventory = db.prepare(`
            SELECT *
            FROM inventory
            WHERE id = ?
          `).get(line.inventory_id);

          if (!inventory) {
            throw httpError(
              `Inventory ${line.inventory_id} no longer exists`,
              404
            );
          }

          const variance =
            Number(line.counted_qty) -
            Number(inventory.quantity);

          if (
            Number(line.counted_qty) <
            Number(inventory.allocated_qty)
          ) {
            throw httpError(
              `Counted quantity for inventory ${inventory.id} is below allocated quantity`,
              409
            );
          }

          if (variance !== 0) {
            const result = updateInventory.run(
              line.counted_qty,
              line.inventory_id,
              line.counted_qty
            );

            if (result.changes !== 1) {
              throw httpError(
                `Unable to reconcile inventory ${line.inventory_id}`,
                409
              );
            }

            insertInventoryTransaction(
              line.inventory_id,
              "CYCLE_COUNT_ADJUSTMENT",
              variance,
              cycleCount.count_number,
              req.user.id
            );

            adjustedLines++;
          }

          updateLine.run(line.id);
        }

        db.prepare(`
          UPDATE cycle_counts
          SET status = 'COMPLETED',
              completed_by = ?,
              completed_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(req.user.id, countId);

        logActivity(
          req.user.id,
          "CYCLE_COUNT",
          "COUNT_COMPLETED",
          cycleCount.count_number,
          `Cycle count completed. Adjusted inventory records: ${adjustedLines}`
        );

        return {
          count_number: cycleCount.count_number,
          total_lines: lines.length,
          adjusted_lines: adjustedLines
        };
      });

      const result = completeCount();

      res.json({
        message: "Cycle count completed and inventory reconciled",
        cycle_count: result,
        status: "COMPLETED"
      });

    } catch (error) {
      res.status(error.statusCode || 500).json({
        message: error.message
      });
    }
  });


  // ======================================================
  // PHASE 5.4: STOCK ADJUSTMENT MANAGEMENT
  // ======================================================

  // CREATE STOCK ADJUSTMENT REQUEST
  app.post("/api/stock-adjustments", (req, res) => {
    try {
      const inventoryId = Number(req.body.inventory_id);
      const quantityChange = Number(req.body.quantity_change);
      const reason = clean(req.body.reason);

      if (!positiveInt(inventoryId)) {
        throw httpError("Valid inventory_id is required");
      }

      if (
        !Number.isInteger(quantityChange) ||
        quantityChange === 0
      ) {
        throw httpError(
          "quantity_change must be a non-zero whole number"
        );
      }

      if (!reason) {
        throw httpError("Adjustment reason is required");
      }

      const inventory = getInventoryRecord(inventoryId);

      if (!inventory) {
        throw httpError("Inventory record not found", 404);
      }

      const adjustmentNumber = uniqueNumber("ADJ");

      const result = db.prepare(`
        INSERT INTO stock_adjustments (
          adjustment_number,
          inventory_id,
          quantity_change,
          reason,
          status,
          requested_by
        )
        VALUES (?, ?, ?, ?, 'PENDING', ?)
      `).run(
        adjustmentNumber,
        inventoryId,
        quantityChange,
        reason,
        req.user.id
      );

      logActivity(
        req.user.id,
        "INVENTORY",
        "ADJUSTMENT_REQUESTED",
        adjustmentNumber,
        `Requested inventory adjustment of ${quantityChange}. Reason: ${reason}`
      );

      res.status(201).json({
        message: "Stock adjustment request created successfully",
        adjustment: {
          id: Number(result.lastInsertRowid),
          adjustment_number: adjustmentNumber,
          inventory_id: inventoryId,
          sku_code: inventory.sku_code,
          current_quantity: inventory.quantity,
          quantity_change: quantityChange,
          reason,
          status: "PENDING"
        }
      });

    } catch (error) {
      res.status(error.statusCode || 500).json({
        message: error.message
      });
    }
  });


  // LIST STOCK ADJUSTMENT REQUESTS
  app.get("/api/stock-adjustments", (req, res) => {
    try {
      const adjustments = db.prepare(`
        SELECT
          a.*,
          i.sku_id,
          s.code AS sku_code,
          s.description AS sku_description,
          l.code AS location_code,
          w.code AS warehouse_code,
          requester.name AS requested_by_name,
          approver.name AS approved_by_name
        FROM stock_adjustments a
        JOIN inventory i ON i.id = a.inventory_id
        JOIN skus s ON s.id = i.sku_id
        JOIN locations l ON l.id = i.location_id
        JOIN warehouses w ON w.id = i.warehouse_id
        LEFT JOIN users requester ON requester.id = a.requested_by
        LEFT JOIN users approver ON approver.id = a.approved_by
        ORDER BY a.id DESC
      `).all();

      res.json({
        count: adjustments.length,
        adjustments
      });

    } catch (error) {
      res.status(500).json({
        message: error.message
      });
    }
  });


  // APPROVE STOCK ADJUSTMENT
  app.post("/api/stock-adjustments/:id/approve", (req, res) => {
    try {
      if (req.user.role !== "ADMIN") {
        throw httpError(
          "Only ADMIN users can approve stock adjustments",
          403
        );
      }

      const adjustmentId = Number(req.params.id);
      const decisionNote = clean(req.body.decision_note);

      if (!positiveInt(adjustmentId)) {
        throw httpError("Invalid adjustment ID");
      }

      const approveAdjustment = db.transaction(() => {
        const adjustment = db.prepare(`
          SELECT *
          FROM stock_adjustments
          WHERE id = ?
        `).get(adjustmentId);

        if (!adjustment) {
          throw httpError("Stock adjustment not found", 404);
        }

        if (adjustment.status !== "PENDING") {
          throw httpError(
            `Cannot approve adjustment with status ${adjustment.status}`,
            409
          );
        }

        const inventory = db.prepare(`
          SELECT *
          FROM inventory
          WHERE id = ?
        `).get(adjustment.inventory_id);

        if (!inventory) {
          throw httpError("Inventory record not found", 404);
        }

        const newQuantity =
          Number(inventory.quantity) +
          Number(adjustment.quantity_change);

        if (newQuantity < 0) {
          throw httpError(
            "Adjustment would make inventory quantity negative",
            409
          );
        }

        if (newQuantity < Number(inventory.allocated_qty)) {
          throw httpError(
            "Adjustment cannot reduce quantity below allocated quantity",
            409
          );
        }

        const updateInventory = db.prepare(`
          UPDATE inventory
          SET quantity = ?,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
            AND quantity = ?
        `).run(
          newQuantity,
          inventory.id,
          inventory.quantity
        );

        if (updateInventory.changes !== 1) {
          throw httpError(
            "Inventory changed during approval. Please retry",
            409
          );
        }

        db.prepare(`
          UPDATE stock_adjustments
          SET status = 'APPROVED',
              approved_by = ?,
              decided_at = CURRENT_TIMESTAMP,
              decision_note = ?
          WHERE id = ?
        `).run(
          req.user.id,
          decisionNote,
          adjustmentId
        );

        insertInventoryTransaction(
          inventory.id,
          "STOCK_ADJUSTMENT",
          adjustment.quantity_change,
          adjustment.adjustment_number,
          req.user.id
        );

        logActivity(
          req.user.id,
          "INVENTORY",
          "ADJUSTMENT_APPROVED",
          adjustment.adjustment_number,
          `Approved adjustment. Old quantity: ${inventory.quantity}, new quantity: ${newQuantity}. ${decisionNote}`
        );

        return {
          adjustment_number: adjustment.adjustment_number,
          inventory_id: inventory.id,
          old_quantity: inventory.quantity,
          quantity_change: adjustment.quantity_change,
          new_quantity: newQuantity,
          status: "APPROVED"
        };
      });

      const result = approveAdjustment();

      res.json({
        message: "Stock adjustment approved successfully",
        adjustment: result
      });

    } catch (error) {
      res.status(error.statusCode || 500).json({
        message: error.message
      });
    }
  });


  // REJECT STOCK ADJUSTMENT
  app.post("/api/stock-adjustments/:id/reject", (req, res) => {
    try {
      if (req.user.role !== "ADMIN") {
        throw httpError(
          "Only ADMIN users can reject stock adjustments",
          403
        );
      }

      const adjustmentId = Number(req.params.id);
      const decisionNote = clean(req.body.decision_note);

      if (!positiveInt(adjustmentId)) {
        throw httpError("Invalid adjustment ID");
      }

      if (!decisionNote) {
        throw httpError(
          "Please provide a reason for rejecting this adjustment"
        );
      }

      const rejectAdjustment = db.transaction(() => {
        const adjustment = db.prepare(`
          SELECT *
          FROM stock_adjustments
          WHERE id = ?
        `).get(adjustmentId);

        if (!adjustment) {
          throw httpError("Stock adjustment not found", 404);
        }

        if (adjustment.status !== "PENDING") {
          throw httpError(
            `Cannot reject adjustment with status ${adjustment.status}`,
            409
          );
        }

        db.prepare(`
          UPDATE stock_adjustments
          SET status = 'REJECTED',
              approved_by = ?,
              decided_at = CURRENT_TIMESTAMP,
              decision_note = ?
          WHERE id = ?
        `).run(
          req.user.id,
          decisionNote,
          adjustmentId
        );

        logActivity(
          req.user.id,
          "INVENTORY",
          "ADJUSTMENT_REJECTED",
          adjustment.adjustment_number,
          `Rejected adjustment. Reason: ${decisionNote}`
        );

        return {
          adjustment_number: adjustment.adjustment_number,
          inventory_id: adjustment.inventory_id,
          quantity_change: adjustment.quantity_change,
          status: "REJECTED",
          decision_note: decisionNote
        };
      });

      const result = rejectAdjustment();

      res.json({
        message: "Stock adjustment rejected successfully",
        adjustment: result
      });

    } catch (error) {
      res.status(error.statusCode || 500).json({
        message: error.message
      });
    }
  });


  // ======================================================
  // PHASE 5.5: INVENTORY REPORTS
  // ======================================================

  // INVENTORY SUMMARY REPORT
  app.get("/api/reports/inventory-summary", (req, res) => {
    try {
      const summary = db.prepare(`
        SELECT
          w.id AS warehouse_id,
          w.code AS warehouse_code,
          w.name AS warehouse_name,
          COUNT(DISTINCT i.id) AS inventory_records,
          COUNT(DISTINCT i.sku_id) AS total_skus,
          COALESCE(SUM(i.quantity), 0) AS total_quantity,
          COALESCE(SUM(i.allocated_qty), 0) AS total_allocated,
          COALESCE(
            SUM(i.quantity - i.allocated_qty), 0
          ) AS total_available
        FROM warehouses w
        LEFT JOIN inventory i ON i.warehouse_id = w.id
        GROUP BY w.id
        ORDER BY w.id
      `).all();

      const totals = db.prepare(`
        SELECT
          COUNT(*) AS inventory_records,
          COUNT(DISTINCT sku_id) AS total_skus,
          COALESCE(SUM(quantity), 0) AS total_quantity,
          COALESCE(SUM(allocated_qty), 0) AS total_allocated,
          COALESCE(
            SUM(quantity - allocated_qty), 0
          ) AS total_available
        FROM inventory
      `).get();

      res.json({
        message: "Inventory summary generated successfully",
        totals,
        warehouses: summary
      });

    } catch (error) {
      res.status(500).json({
        message: error.message
      });
    }
  });


  // INVENTORY TRANSACTION HISTORY FOR ONE INVENTORY RECORD
  app.get("/api/inventory/:id/transactions", (req, res) => {
    try {
      const inventoryId = Number(req.params.id);

      if (!positiveInt(inventoryId)) {
        throw httpError("Invalid inventory ID");
      }

      const inventory = getInventoryRecord(inventoryId);

      if (!inventory) {
        throw httpError("Inventory record not found", 404);
      }

      const transactions = db.prepare(`
        SELECT
          t.*,
          u.name AS performed_by_name
        FROM inventory_transactions t
        LEFT JOIN users u ON u.id = t.performed_by
        WHERE t.inventory_id = ?
        ORDER BY t.id DESC
      `).all(inventoryId);

      res.json({
        inventory: {
          id: inventory.id,
          sku_code: inventory.sku_code,
          sku_description: inventory.sku_description,
          warehouse_code: inventory.warehouse_code,
          location_code: inventory.location_code,
          quantity: inventory.quantity,
          allocated_qty: inventory.allocated_qty,
          available_qty:
            Number(inventory.quantity) -
            Number(inventory.allocated_qty)
        },
        count: transactions.length,
        transactions
      });

    } catch (error) {
      res.status(error.statusCode || 500).json({
        message: error.message
      });
    }
  });


  // ALL INVENTORY TRANSACTION REPORT
  app.get("/api/reports/inventory-transactions", (req, res) => {
    try {
      const inventoryId =
        req.query.inventory_id === undefined
          ? null
          : Number(req.query.inventory_id);

      if (
        inventoryId !== null &&
        !positiveInt(inventoryId)
      ) {
        throw httpError("Invalid inventory_id");
      }

      const transactionType = clean(
        req.query.transaction_type
      );

      const limitValue =
        req.query.limit === undefined
          ? 100
          : Number(req.query.limit);

      if (
        !Number.isInteger(limitValue) ||
        limitValue < 1 ||
        limitValue > 500
      ) {
        throw httpError("limit must be between 1 and 500");
      }

      let sql = `
        SELECT
          t.*,
          i.sku_id,
          s.code AS sku_code,
          s.description AS sku_description,
          w.code AS warehouse_code,
          l.code AS location_code,
          u.name AS performed_by_name
        FROM inventory_transactions t
        JOIN inventory i ON i.id = t.inventory_id
        JOIN skus s ON s.id = i.sku_id
        JOIN warehouses w ON w.id = i.warehouse_id
        JOIN locations l ON l.id = i.location_id
        LEFT JOIN users u ON u.id = t.performed_by
        WHERE 1 = 1
      `;

      const params = [];

      if (inventoryId !== null) {
        sql += " AND t.inventory_id = ?";
        params.push(inventoryId);
      }

      if (transactionType) {
        sql += " AND t.transaction_type = ?";
        params.push(transactionType);
      }

      sql += " ORDER BY t.id DESC LIMIT ?";
      params.push(limitValue);

      const transactions = db.prepare(sql).all(...params);

      res.json({
        count: transactions.length,
        limit: limitValue,
        filters: {
          inventory_id: inventoryId,
          transaction_type: transactionType || null
        },
        transactions
      });

    } catch (error) {
      res.status(error.statusCode || 500).json({
        message: error.message
      });
    }
  });


  // ======================================================
  // PHASE 5 REGISTRATION COMPLETED
  // =============================
  // =========================

  console.log("Phase 5 inventory operations registered successfully");
}