import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { initialize } from "../server/db/migrations.ts";
import { resetPassword } from "../server/users/users.ts";

// Piped input is read whole, one answer per line.
async function pipedLines() {
  let text = "";
  for await (const chunk of process.stdin.setEncoding("utf8")) text += chunk;
  return text.split(/\r?\n/);
}

function hidden(prompt) {
  process.stdout.write(prompt);
  return new Promise((resolve, reject) => {
    let value = "";
    const finish = (settle, result) => {
      process.stdin.off("data", read);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write("\n");
      settle(result);
    };
    const read = (chunk) => {
      for (const character of chunk) {
        if (character === "\r" || character === "\n" || character === "\u0004") return finish(resolve, value);
        if (character === "\u0003") return finish(reject, new Error("Cancelled"));
        if (character === "\u007f" || character === "\b") value = value.slice(0, -1);
        else if (character >= " ") value += character;
      }
    };
    process.stdin.setRawMode(true);
    process.stdin.setEncoding("utf8").on("data", read).resume();
  });
}

function findUser(db, name) {
  const users = db.prepare("SELECT id, username FROM users WHERE username IS NOT NULL ORDER BY id").all();
  if (!users.length) throw new Error("Sign-in is not set up. Set a password under Settings in the app.");
  if (name === undefined && users.length > 1) throw new Error("Name the user: npm run reset-password -- <username>");
  const user = name === undefined ? users[0] : db.prepare("SELECT id, username FROM users WHERE username = ?").get(name);
  if (!user) throw new Error("No user has that username.");
  return user;
}

let db;
try {
  const args = process.argv.slice(2);
  if (args.length > 1) throw new Error("Pass at most a username. The password is asked for, never passed as an argument.");
  const file = join(process.env.NESTEGG_DATA_DIR ?? join(process.cwd(), "data"), "nestegg.sqlite");
  if (!existsSync(file)) throw new Error("No database found. Set NESTEGG_DATA_DIR to the app's data directory.");
  db = new DatabaseSync(file);
  initialize(db);
  const user = findUser(db, args[0]);
  const lines = process.stdin.isTTY ? null : await pipedLines();
  const ask = async (prompt) => lines ? lines.shift() ?? "" : hidden(prompt);
  const password = await ask(`New password for ${user.username}: `);
  if (password !== await ask("Confirm password: ")) throw new Error("The passwords do not match.");
  resetPassword(db, Number(user.id), password);
  console.log(`Password changed for ${user.username}. Every device is signed out.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Could not reset the password.");
  process.exitCode = 1;
} finally {
  db?.close();
}
