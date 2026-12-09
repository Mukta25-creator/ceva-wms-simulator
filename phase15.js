const MESSAGE_STATUSES = [
  "RECEIVED",
  "QUEUED",
  "PROCESSING",
  "SUCCESS",
  "FAILED",
  "RETRYING"
];

export function registerPhase15Routes(app, db) {
  // --------------------------------------------------
  // PHASE 15.1: INTERFACE DATABASE
  // --------------------------------------------------

  db.exec(`
    CREATE TABLE IF NOT EXISTS interface_configs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      interface_key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      system_name TEXT NOT NULL,
      direction TEXT NOT NULL
        CHECK(direction IN ('INBOUND', 'OUTBOUND', 'BIDIRECTIONAL')),
      protocol TEXT NOT NULL DEFAULT 'REST',
      description TEXT DEFAULT '',
      endpoint_url TEXT DEFAULT '',
      is_enabled INTEGER NOT NULL DEFAULT 1
        CHECK(is_enabled IN (0, 1)),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS interface_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      message_key TEXT NOT NULL UNIQUE,
      config_id INTEGER REFERENCES interface_configs(id),
      direction TEXT NOT NULL
        CHECK(direction IN ('INBOUND', 'OUTBOUND')),
      message_type TEXT NOT NULL,
      external_reference TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'RECEIVED'
        CHECK(status IN (
          'RECEIVED', 'QUEUED', 'PROCESSING',
          'SUCCESS', 'FAILED', 'RETRYING'
        )),
      payload_json TEXT,
      response_json TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      error_message TEXT,
      received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      processed_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS interface_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      message_id INTEGER NOT NULL
        REFERENCES interface_messages(id),
      log_level TEXT NOT NULL DEFAULT 'INFO'
        CHECK(log_level IN ('INFO', 'WARNING', 'ERROR')),
      action TEXT NOT NULL,
      details TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_interface_messages_status
      ON interface_messages(status);

    CREATE INDEX IF NOT EXISTS idx_interface_messages_direction
      ON interface_messages(direction);

    CREATE INDEX IF NOT EXISTS idx_interface_messages_created
      ON interface_messages(created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_interface_messages_config
      ON interface_messages(config_id);

    CREATE INDEX IF NOT EXISTS idx_interface_logs_message
      ON interface_logs(message_id, created_at DESC);
  `);

  // --------------------------------------------------
  // INITIAL DEMONSTRATION CONFIGURATIONS
  // No credentials or live endpoints are stored.
  // --------------------------------------------------

  const insertConfig = db.prepare(`
    INSERT OR IGNORE INTO interface_configs
      (interface_key, name, system_name, direction, protocol, description)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  insertConfig.run(
    "ERP_ORDER_INBOUND",
    "ERP Order Import",
    "ERP",
    "INBOUND",
    "REST",
    "Receives customer orders from an ERP system"
  );

  insertConfig.run(
    "ERP_INVENTORY_OUTBOUND",
    "ERP Inventory Update",
    "ERP",
    "OUTBOUND",
    "REST",
    "Sends inventory updates to an ERP system"
  );

  insertConfig.run(
    "CARRIER_SHIPMENT_OUTBOUND",
    "Carrier Shipment Interface",
    "CARRIER",
    "OUTBOUND",
    "REST",
    "Sends shipment requests to a carrier"
  );

  // --------------------------------------------------
  // SUMMARY
  // --------------------------------------------------

  app.get("/api/interfaces/summary", (_req, res) => {
    const total = db.prepare(`
      SELECT COUNT(*) AS count FROM interface_messages
    `).get();

    const byStatus = db.prepare(`
      SELECT status, COUNT(*) AS count
      FROM interface_messages
      GROUP BY status
    `).all();

    const byDirection = db.prepare(`
      SELECT direction, COUNT(*) AS count
      FROM interface_messages
      GROUP BY direction
    `).all();

    const enabledConfigs = db.prepare(`
      SELECT COUNT(*) AS count
      FROM interface_configs
      WHERE is_enabled = 1
    `).get();

    res.json({
      totalMessages: total.count,
      enabledInterfaces: enabledConfigs.count,
      statuses: byStatus,
      directions: byDirection
    });
  });

  // --------------------------------------------------
  // INTERFACE CONFIGURATIONS
  // --------------------------------------------------

  app.get("/api/interfaces/configs", (_req, res) => {
    const configs = db.prepare(`
      SELECT
        c.id,
        c.interface_key,
        c.name,
        c.system_name,
        c.direction,
        c.protocol,
        c.description,
        c.endpoint_url,
        c.is_enabled,
        c.created_at,
        c.updated_at,
        COUNT(m.id) AS total_messages
      FROM interface_configs c
      LEFT JOIN interface_messages m ON m.config_id = c.id
      GROUP BY c.id
      ORDER BY c.id
    `).all();

    res.json({ configs });
  });

  // --------------------------------------------------
  // MESSAGE LIST WITH FILTERS AND PAGINATION
  // --------------------------------------------------

  app.get("/api/interfaces/messages", (req, res) => {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(req.query.limit, 10) || 20)
    );

    const conditions = [];
    const params = [];

    if (req.query.status) {
      if (!MESSAGE_STATUSES.includes(String(req.query.status).toUpperCase())) {
        return res.status(400).json({ message: "Invalid message status" });
      }

      conditions.push("m.status = ?");
      params.push(String(req.query.status).toUpperCase());
    }

    if (req.query.direction) {
      const direction = String(req.query.direction).toUpperCase();

      if (!["INBOUND", "OUTBOUND"].includes(direction)) {
        return res.status(400).json({ message: "Invalid message direction" });
      }

      conditions.push("m.direction = ?");
      params.push(direction);
    }

    if (req.query.config_id !== undefined) {
      const configId = Number(req.query.config_id);

      if (!Number.isSafeInteger(configId) || configId <= 0) {
        return res.status(400).json({ message: "Invalid config_id" });
      }

      conditions.push("m.config_id = ?");
      params.push(configId);
    }

    const where = conditions.length
      ? `WHERE ${conditions.join(" AND ")}`
      : "";

    const total = db.prepare(`
      SELECT COUNT(*) AS count
      FROM interface_messages m
      ${where}
    `).get(...params).count;

    const messages = db.prepare(`
      SELECT
        m.id,
        m.message_key,
        m.config_id,
        c.name AS interface_name,
        m.direction,
        m.message_type,
        m.external_reference,
        m.status,
        m.attempts,
        m.max_attempts,
        m.error_message,
        m.received_at,
        m.processed_at,
        m.created_at,
        m.updated_at
      FROM interface_messages m
      LEFT JOIN interface_configs c ON c.id = m.config_id
      ${where}
      ORDER BY m.id DESC
      LIMIT ? OFFSET ?
    `).all(...params, limit, (page - 1) * limit);

    res.json({
      messages,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit)
      }
    });
  });

  // --------------------------------------------------
  // MESSAGE DETAILS
  // --------------------------------------------------

  app.get("/api/interfaces/messages/:id", (req, res) => {
    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({ message: "Invalid message ID" });
    }

    const message = db.prepare(`
      SELECT
        m.*,
        c.name AS interface_name,
        c.system_name
      FROM interface_messages m
      LEFT JOIN interface_configs c ON c.id = m.config_id
      WHERE m.id = ?
    `).get(id);

    if (!message) {
      return res.status(404).json({ message: "Interface message not found" });
    }

    res.json({ message });
  });

  // --------------------------------------------------
  // MESSAGE PROCESSING LOGS
  // --------------------------------------------------

  app.get("/api/interfaces/messages/:id/logs", (req, res) => {
    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({ message: "Invalid message ID" });
    }

    const exists = db.prepare(`
      SELECT id FROM interface_messages WHERE id = ?
    `).get(id);

    if (!exists) {
      return res.status(404).json({ message: "Interface message not found" });
    }

    const logs = db.prepare(`
      SELECT id, message_id, log_level, action, details, created_at
      FROM interface_logs
      WHERE message_id = ?
      ORDER BY id DESC
    `).all(id);

    res.json({ logs });
  });


  // --------------------------------------------------
  // PHASE 15.3: SIMULATED INBOUND ERP ORDER IMPORT
  // --------------------------------------------------

  app.post("/api/interfaces/inbound/erp-orders", (req, res) => {
    const payload = req.body && typeof req.body === "object"
      ? req.body
      : {};

    const config = db.prepare(`
      SELECT id, interface_key, name, is_enabled
      FROM interface_configs
      WHERE interface_key = 'ERP_ORDER_INBOUND'
    `).get();

    if (!config) {
      return res.status(404).json({
        message: "ERP Order Import interface is not configured"
      });
    }

    if (!config.is_enabled) {
      return res.status(409).json({
        message: "ERP Order Import interface is disabled"
      });
    }

    const externalId = String(payload.external_order_id ?? "").trim();
    const orderNumber = String(payload.order_number ?? "").trim();
    const customerName = String(payload.customer_name ?? "").trim();
    const warehouseCode = String(payload.warehouse_code ?? "").trim();
    const notes = String(payload.notes ?? "").trim();
    const lines = payload.lines;

    // Idempotency: never import the same external order twice.
    if (externalId) {
      const existing = db.prepare(`
        SELECT id, message_key, status, response_json
        FROM interface_messages
        WHERE config_id = ?
          AND external_reference = ?
          AND status IN ('SUCCESS', 'PROCESSING', 'RECEIVED', 'QUEUED', 'RETRYING')
        ORDER BY id DESC
        LIMIT 1
      `).get(config.id, externalId);

      if (existing) {
        return res.status(409).json({
          message: "This ERP order has already been received",
          duplicate: true,
          existing_message: existing
        });
      }
    }

    let validationError = "";

    if (!externalId || externalId.length > 100) {
      validationError = "external_order_id is required and must be at most 100 characters";
    } else if (!orderNumber || orderNumber.length > 80) {
      validationError = "order_number is required and must be at most 80 characters";
    } else if (!customerName || customerName.length > 120) {
      validationError = "customer_name is required and must be at most 120 characters";
    } else if (!warehouseCode || warehouseCode.length > 30) {
      validationError = "A valid warehouse_code is required";
    } else if (notes.length > 500) {
      validationError = "notes must not exceed 500 characters";
    } else if (!Array.isArray(lines) || lines.length === 0 || lines.length > 100) {
      validationError = "Provide between 1 and 100 order lines";
    }

    const normalizedLines = [];

    if (!validationError) {
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index] || {};
        const skuCode = String(line.sku_code ?? "").trim();
        const quantity = Number(line.quantity);

        if (!skuCode || skuCode.length > 80) {
          validationError = `Order line ${index + 1}: valid sku_code is required`;
          break;
        }

        if (!Number.isSafeInteger(quantity) || quantity <= 0 || quantity > 1000000) {
          validationError = `Order line ${index + 1}: quantity must be a positive whole number`;
          break;
        }

        const sku = db.prepare(`
          SELECT id, code
          FROM skus
          WHERE code = ? AND status = 'ACTIVE'
        `).get(skuCode);

        if (!sku) {
          validationError = `Order line ${index + 1}: active SKU ${skuCode} was not found`;
          break;
        }

        normalizedLines.push({
          sku_id: sku.id,
          sku_code: sku.code,
          quantity
        });
      }
    }

    const warehouse = !validationError
      ? db.prepare(`
          SELECT id, code
          FROM warehouses
          WHERE code = ? AND status = 'ACTIVE'
        `).get(warehouseCode)
      : null;

    if (!validationError && !warehouse) {
      validationError = `Active warehouse ${warehouseCode} was not found`;
    }

    const messageKey = `ERP-IN-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const safePayload = JSON.stringify(payload);

    // Capture invalid messages for investigation instead of silently discarding them.
    if (validationError) {
      const recordFailure = db.transaction(() => {
        const result = db.prepare(`
          INSERT INTO interface_messages (
            message_key, config_id, direction, message_type,
            external_reference, status, payload_json,
            attempts, max_attempts, error_message, processed_at
          )
          VALUES (?, ?, 'INBOUND', 'ERP_ORDER', ?, 'FAILED', ?, 1, 3, ?, CURRENT_TIMESTAMP)
        `).run(
          messageKey,
          config.id,
          externalId,
          safePayload,
          validationError
        );

        db.prepare(`
          INSERT INTO interface_logs (message_id, log_level, action, details)
          VALUES (?, 'ERROR', 'VALIDATION_FAILED', ?)
        `).run(result.lastInsertRowid, validationError);

        return Number(result.lastInsertRowid);
      });

      const messageId = recordFailure();

      return res.status(422).json({
        message: "ERP order validation failed",
        interface_message_id: messageId,
        message_key: messageKey,
        status: "FAILED",
        error: validationError
      });
    }

    try {
      const importOrder = db.transaction(() => {
        const messageResult = db.prepare(`
          INSERT INTO interface_messages (
            message_key, config_id, direction, message_type,
            external_reference, status, payload_json,
            attempts, max_attempts
          )
          VALUES (?, ?, 'INBOUND', 'ERP_ORDER', ?, 'PROCESSING', ?, 1, 3)
        `).run(
          messageKey,
          config.id,
          externalId,
          safePayload
        );

        const messageId = Number(messageResult.lastInsertRowid);

        const addLog = db.prepare(`
          INSERT INTO interface_logs (
            message_id, log_level, action, details
          )
          VALUES (?, ?, ?, ?)
        `);

        addLog.run(messageId, "INFO", "MESSAGE_RECEIVED", "Inbound ERP order received");
        addLog.run(messageId, "INFO", "VALIDATION_SUCCESS", "Warehouse and all SKU references validated");

        const orderResult = db.prepare(`
          INSERT INTO orders (
            order_number, customer_name, warehouse_id, status, notes
          )
          VALUES (?, ?, ?, 'CREATED', ?)
        `).run(
          orderNumber,
          customerName,
          warehouse.id,
          notes
        );

        const orderId = Number(orderResult.lastInsertRowid);

        const insertLine = db.prepare(`
          INSERT INTO order_lines (order_id, sku_id, ordered_qty)
          VALUES (?, ?, ?)
        `);

        for (const line of normalizedLines) {
          insertLine.run(orderId, line.sku_id, line.quantity);
        }

        const response = {
          order_id: orderId,
          order_number: orderNumber,
          external_order_id: externalId,
          warehouse_code: warehouse.code,
          imported_lines: normalizedLines.length,
          status: "CREATED"
        };

        db.prepare(`
          UPDATE interface_messages
          SET status = 'SUCCESS',
              response_json = ?,
              processed_at = CURRENT_TIMESTAMP,
              updated_at = CURRENT_TIMESTAMP,
              error_message = NULL
          WHERE id = ?
        `).run(JSON.stringify(response), messageId);

        addLog.run(messageId, "INFO", "ORDER_CREATED", `WareNex order ${orderNumber} created`);
        addLog.run(messageId, "INFO", "PROCESSING_SUCCESS", "ERP order imported successfully");

        return { messageId, response };
      });

      const result = importOrder();

      return res.status(201).json({
        message: "ERP order imported successfully",
        interface_message_id: result.messageId,
        message_key: messageKey,
        status: "SUCCESS",
        order: result.response
      });
    } catch (error) {
      // The order transaction has rolled back. Record the failed interface message.
      try {
        const recordFailure = db.transaction(() => {
          const result = db.prepare(`
            INSERT INTO interface_messages (
              message_key, config_id, direction, message_type,
              external_reference, status, payload_json,
              attempts, max_attempts, error_message, processed_at
            )
            VALUES (?, ?, 'INBOUND', 'ERP_ORDER', ?, 'FAILED', ?, 1, 3, ?, CURRENT_TIMESTAMP)
          `).run(
            messageKey,
            config.id,
            externalId,
            safePayload,
            "Order import failed. Check message logs."
          );

          db.prepare(`
            INSERT INTO interface_logs (message_id, log_level, action, details)
            VALUES (?, 'ERROR', 'PROCESSING_FAILED', ?)
          `).run(
            result.lastInsertRowid,
            String(error.message || "Unknown database error").slice(0, 500)
          );

          return Number(result.lastInsertRowid);
        });

        const messageId = recordFailure();

        return res.status(500).json({
          message: "ERP order import failed",
          interface_message_id: messageId,
          message_key: messageKey,
          status: "FAILED"
        });
      } catch (loggingError) {
        console.error("Phase 15 inbound failure logging error:", loggingError);
        return res.status(500).json({
          message: "ERP order import failed and the interface failure could not be recorded"
        });
      }
    }
  });

  console.log("Phase 15.1 interface database and monitoring APIs registered successfully");
}
