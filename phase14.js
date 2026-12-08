import { generateAutomaticAlerts } from "./phase13.js";

const runningJobs = new Set();
let schedulerStarted = false;
let schedulerTimer = null;

function runJob(db, job) {
  if (runningJobs.has(job.id)) {
    return { skipped: true, reason: "Job is already running" };
  }

  runningJobs.add(job.id);

  const startedAt = Date.now();

  let runId = null;

  try {
    const run = db.prepare(`
      INSERT INTO job_runs (job_id, status, started_at)
      VALUES (?, 'RUNNING', CURRENT_TIMESTAMP)
    `).run(job.id);

    runId = Number(run.lastInsertRowid);

    let result;

    if (job.job_key === "NOTIFICATION_GENERATION") {
      result = generateAutomaticAlerts(db);
    } else if (job.job_key === "JOB_HEALTH_MONITOR") {
      const failed = db.prepare(`
        SELECT COUNT(*) AS count
        FROM job_runs
        WHERE status = 'FAILED'
          AND started_at >= datetime('now', '-24 hours')
      `).get();

      const overdue = db.prepare(`
        SELECT COUNT(*) AS count
        FROM scheduled_jobs
        WHERE is_enabled = 1
          AND id <> ?
          AND datetime(last_run_at, '+' || interval_seconds || ' seconds')
              < datetime('now')
      `).get(job.id);

      result = {
        message: "Job health check completed",
        failedRunsLast24Hours: failed.count,
        overdueJobs: overdue.count
      };
    } else {
      throw new Error(`Unsupported job type: ${job.job_key}`);
    }

    const duration = Date.now() - startedAt;

    db.prepare(`
      UPDATE job_runs
      SET status = 'SUCCESS',
          finished_at = CURRENT_TIMESTAMP,
          duration_ms = ?,
          result_json = ?
      WHERE id = ?
    `).run(duration, JSON.stringify(result), runId);

    db.prepare(`
      UPDATE scheduled_jobs
      SET last_run_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(job.id);

    return {
      runId,
      status: "SUCCESS",
      duration_ms: duration,
      result
    };
  } catch (error) {
    const duration = Date.now() - startedAt;

    if (runId !== null) {
      db.prepare(`
        UPDATE job_runs
        SET status = 'FAILED',
            finished_at = CURRENT_TIMESTAMP,
            duration_ms = ?,
            error_message = ?
        WHERE id = ?
      `).run(duration, String(error.message || error), runId);
    }

    db.prepare(`
      UPDATE scheduled_jobs
      SET last_run_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(job.id);

    return {
      runId,
      status: "FAILED",
      duration_ms: duration,
      error: String(error.message || error)
    };
  } finally {
    runningJobs.delete(job.id);
  }
}

export function registerPhase14Routes(app, db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS scheduled_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      interval_seconds INTEGER NOT NULL DEFAULT 300,
      is_enabled INTEGER NOT NULL DEFAULT 1
        CHECK(is_enabled IN (0, 1)),
      last_run_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS job_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL REFERENCES scheduled_jobs(id),
      status TEXT NOT NULL
        CHECK(status IN ('RUNNING', 'SUCCESS', 'FAILED')),
      started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      finished_at TEXT,
      duration_ms INTEGER,
      result_json TEXT,
      error_message TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_job_runs_job_started
    ON job_runs(job_id, started_at DESC);
  `);

  const insertJob = db.prepare(`
    INSERT OR IGNORE INTO scheduled_jobs
      (job_key, name, description, interval_seconds, is_enabled)
    VALUES (?, ?, ?, ?, 1)
  `);

  insertJob.run(
    "NOTIFICATION_GENERATION",
    "Automatic Notification Generation",
    "Scans low stock, replenishment, inbound, orders and exceptions",
    300
  );

  insertJob.run(
    "JOB_HEALTH_MONITOR",
    "Scheduled Job Health Monitor",
    "Monitors recent job failures and overdue scheduled jobs",
    300
  );

  app.get("/api/jobs", (req, res) => {
    const jobs = db.prepare(`
      SELECT
        j.*,
        (SELECT COUNT(*) FROM job_runs r WHERE r.job_id = j.id)
          AS total_runs,
        (SELECT r.status FROM job_runs r
         WHERE r.job_id = j.id ORDER BY r.id DESC LIMIT 1)
          AS last_status,
        (SELECT r.finished_at FROM job_runs r
         WHERE r.job_id = j.id ORDER BY r.id DESC LIMIT 1)
          AS last_finished_at
      FROM scheduled_jobs j
      ORDER BY j.id
    `).all();

    res.json({ jobs });
  });

  app.get("/api/jobs/:id/runs", (req, res) => {
    const id = Number(req.params.id);
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: "Invalid job ID" });
    }

    const job = db.prepare(
      "SELECT id, name FROM scheduled_jobs WHERE id = ?"
    ).get(id);

    if (!job) {
      return res.status(404).json({ message: "Scheduled job not found" });
    }

    const total = db.prepare(
      "SELECT COUNT(*) AS count FROM job_runs WHERE job_id = ?"
    ).get(id).count;

    const runs = db.prepare(`
      SELECT *
      FROM job_runs
      WHERE job_id = ?
      ORDER BY id DESC
      LIMIT ? OFFSET ?
    `).all(id, limit, (page - 1) * limit);

    res.json({
      job,
      runs,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit)
      }
    });
  });

  app.post("/api/jobs/:id/run", (req, res) => {
    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: "Invalid job ID" });
    }

    const job = db.prepare(
      "SELECT * FROM scheduled_jobs WHERE id = ?"
    ).get(id);

    if (!job) {
      return res.status(404).json({ message: "Scheduled job not found" });
    }

    if (!job.is_enabled) {
      return res.status(409).json({ message: "This job is disabled" });
    }

    const result = runJob(db, job);

    if (result.skipped) {
      return res.status(409).json(result);
    }

    res.status(result.status === "SUCCESS" ? 200 : 500).json(result);
  });

  app.patch("/api/jobs/:id/status", (req, res) => {
    const id = Number(req.params.id);
    const enabled = req.body?.enabled;

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: "Invalid job ID" });
    }

    if (typeof enabled !== "boolean") {
      return res.status(400).json({
        message: "enabled must be true or false"
      });
    }

    const result = db.prepare(`
      UPDATE scheduled_jobs
      SET is_enabled = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(enabled ? 1 : 0, id);

    if (!result.changes) {
      return res.status(404).json({ message: "Scheduled job not found" });
    }

    res.json({
      message: enabled ? "Job enabled" : "Job disabled",
      id,
      enabled
    });
  });

  app.put("/api/jobs/:id/schedule", (req, res) => {
    const id = Number(req.params.id);
    const interval = Number(req.body?.interval_seconds);

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: "Invalid job ID" });
    }

    if (!Number.isInteger(interval) || interval < 60 || interval > 86400) {
      return res.status(400).json({
        message: "Interval must be between 60 and 86400 seconds"
      });
    }

    const result = db.prepare(`
      UPDATE scheduled_jobs
      SET interval_seconds = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(interval, id);

    if (!result.changes) {
      return res.status(404).json({ message: "Scheduled job not found" });
    }

    res.json({
      message: "Job schedule updated",
      id,
      interval_seconds: interval
    });
  });

  console.log("Phase 14 scheduled job APIs registered successfully");
}

export function startPhase14Scheduler(db) {
  if (schedulerStarted) return;

  schedulerStarted = true;

  const tick = () => {
    try {
      const dueJobs = db.prepare(`
        SELECT *
        FROM scheduled_jobs
        WHERE is_enabled = 1
          AND datetime(last_run_at, '+' || interval_seconds || ' seconds')
              <= datetime('now')
        ORDER BY id
      `).all();

      for (const job of dueJobs) {
        const result = runJob(db, job);

        if (result.status === "FAILED") {
          console.error(
            `Scheduled job ${job.job_key} failed:`,
            result.error
          );
        }
      }
    } catch (error) {
      console.error("Phase 14 scheduler error:", error);
    }
  };

  schedulerTimer = setInterval(tick, 10000);

  console.log("Phase 14 background scheduler started");
}

export function stopPhase14Scheduler() {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }

  schedulerStarted = false;
  console.log("Phase 14 background scheduler stopped");
}
