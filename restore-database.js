import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

const backupPath = process.argv[2];
const destinationPath = process.argv[3];

if (!backupPath || !destinationPath) {
  console.error(
    "Usage: node restore-database.js <backup-file> <destination-file>"
  );
  process.exit(1);
}

const source = path.resolve(backupPath);
const destination = path.resolve(destinationPath);

if (!fs.existsSync(source)) {
  console.error("Backup file does not exist.");
  process.exit(1);
}

if (source === destination) {
  console.error("Source and destination must be different.");
  process.exit(1);
}

if (fs.existsSync(destination)) {
  console.error("Destination already exists. Restore cancelled.");
  process.exit(1);
}

let backup;
let restored;

try {
  backup = new Database(source, {
    readonly: true,
    fileMustExist: true
  });

  const integrity = backup.pragma("integrity_check");
  const foreignKeys = backup.pragma("foreign_key_check");

  if (integrity[0].integrity_check !== "ok") {
    throw new Error("Backup integrity check failed.");
  }

  if (foreignKeys.length !== 0) {
    throw new Error("Backup contains foreign-key violations.");
  }

  backup.close();
  backup = null;

  fs.mkdirSync(path.dirname(destination), { recursive: true });

  fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);

  restored = new Database(destination, {
    readonly: true,
    fileMustExist: true
  });

  const restoredIntegrity = restored.pragma("integrity_check");
  const restoredForeignKeys = restored.pragma("foreign_key_check");

  if (
    restoredIntegrity[0].integrity_check !== "ok" ||
    restoredForeignKeys.length !== 0
  ) {
    throw new Error("Restored database verification failed.");
  }

  const tableCount = restored.prepare(`
    SELECT COUNT(*) AS total
    FROM sqlite_master
    WHERE type = 'table'
      AND name NOT LIKE 'sqlite_%'
  `).get().total;

  console.log("========== DATABASE RESTORE ==========");
  console.log("Status: SUCCESS");
  console.log(`Source: ${source}`);
  console.log(`Destination: ${destination}`);
  console.log(`Tables: ${tableCount}`);
  console.log("Integrity: ok");
  console.log("Foreign-key violations: 0");
} catch (error) {
  console.error("RESTORE FAILED:", error.message);
  if (fs.existsSync(destination)) {
    fs.rmSync(destination, { force: true });
  }
  process.exitCode = 1;
} finally {
  if (backup && backup.open) backup.close();
  if (restored && restored.open) restored.close();
}
