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

  console.log("Phase 15.1 interface database and monitoring APIs registered successfully");
}
