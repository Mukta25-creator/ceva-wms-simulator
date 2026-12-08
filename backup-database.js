import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

const sourcePath = "/workspaces/data/wms.sqlite";
const backupDir = "/workspaces/warenex-backups";

fs.mkdirSync(backupDir, { recursive: true });

const timestamp = new Date()
  .toISOString()
  .replace(/[:.]/g, "-");

const backupPath = path.join(
  backupDir,
  `warenex-backup-${timestamp}.sqlite`
);

let source;
let snapshot;

try {
  source = new Database(sourcePath, {
    readonly: true,
    fileMustExist: true
  });

  await source.backup(backupPath);
  source.close();
  source = null;

  snapshot = new Database(backupPath);

  snapshot.pragma("journal_mode = DELETE");

  const integrity = snapshot.pragma("integrity_check");
  const foreignKeys = snapshot.pragma("foreign_key_check");

  if (integrity[0].integrity_check !== "ok") {
    throw new Error("SQLite integrity check failed.");
  }

  if (foreignKeys.length !== 0) {
    throw new Error(
      `Foreign-key violations found: ${foreignKeys.length}`
    );
  }

  const tableCount = snapshot.prepare(`
    SELECT COUNT(*) AS total
    FROM sqlite_master
    WHERE type = 'table'
      AND name NOT LIKE 'sqlite_%'
  `).get().total;

  if (tableCount === 0) {
    throw new Error("Backup contains no application tables.");
  }

  snapshot.close();
  snapshot = null;

  const stats = fs.statSync(backupPath);

  console.log("========== WARENEX DATABASE BACKUP ==========");
  console.log("Status: SUCCESS");
  console.log(`File: ${backupPath}`);
  console.log(`Size: ${stats.size} bytes`);
  console.log(`Tables: ${tableCount}`);
  console.log("Integrity: ok");
  console.log("Foreign-key violations: 0");
  console.log("Journal mode: DELETE");
} catch (error) {
  console.error("BACKUP FAILED:", error.message);
  process.exitCode = 1;
} finally {
  if (snapshot && snapshot.open) snapshot.close();
  if (source && source.open) source.close();

  if (process.exitCode) {
    fs.rmSync(backupPath, { force: true });
  }
}
