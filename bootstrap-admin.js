import "dotenv/config";
import bcrypt from "bcryptjs";
import readline from "node:readline";
import db from "./database.js";

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  terminal: true
});

function ask(question) {
  return new Promise((resolve) => rl.question(question, resolve));
}

function askHidden(question) {
  return new Promise((resolve) => {
    process.stdout.write(question);

    const originalWrite = rl._writeToOutput;

    rl._writeToOutput = function (value) {
      if (value.includes("\\n") || value.includes("\\r")) {
        process.stdout.write(value);
      }
    };

    rl.question("", (answer) => {
      rl._writeToOutput = originalWrite;
      process.stdout.write("\\n");
      resolve(answer);
    });
  });
}

try {
  const userCount = db
    .prepare("SELECT COUNT(*) AS count FROM users")
    .get().count;

  if (userCount > 0) {
    console.error(
      `Bootstrap stopped: ${userCount} user record(s) already exist.`
    );
    console.error(
      "For safety, this command only creates the first administrator in an empty database."
    );
    process.exitCode = 1;
  } else {
    console.log("WareNex first administrator setup");
    console.log("Use a unique password of at least 12 characters.\n");

    const name = (await ask("Administrator name: ")).trim();
    const email = (await ask("Administrator email: ")).trim().toLowerCase();
    const password = await askHidden("Password (input hidden): ");
    const confirmation = await askHidden("Confirm password: ");

    if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error("Enter a valid name and email address.");
    }

    if (password.length < 12 || password.length > 128) {
      throw new Error("Password must contain between 12 and 128 characters.");
    }

    if (password !== confirmation) {
      throw new Error("Passwords do not match.");
    }

    const existingEmail = db
      .prepare("SELECT id FROM users WHERE email = ?")
      .get(email);

    if (existingEmail) {
      throw new Error("That email address is already registered.");
    }

    const passwordHash = await bcrypt.hash(password, 12);

    db.prepare(`
      INSERT INTO users (name, email, password_hash, role)
      VALUES (?, ?, ?, 'ADMIN')
    `).run(name, email, passwordHash);

    console.log(`\nAdministrator created successfully: ${email}`);
    console.log("Sign in through the WareNex login page.");
  }
} catch (error) {
  console.error("\nAdministrator setup failed:", error.message);
  process.exitCode = 1;
} finally {
  rl.close();
  db.close();
}
