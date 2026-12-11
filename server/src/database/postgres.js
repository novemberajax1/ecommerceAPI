import dotenv from "dotenv"; //load the env file into process.env. storing configuration separate from code
import pgPromise from "pg-promise";
import path from "node:path";

//!makes the file lookup relative to the location of this file
dotenv.config({
  path: path.resolve(import.meta.dirname, "../../../.env"),
});

//initialize instasnce
const pgp = pgPromise();

//connection
if (!process.env.DATABASE_URL) {
  throw new Error("Missing required environmental variable");
}

const db = pgp(process.env.DATABASE_URL);

// Shared query helpers for module-owned repositories.
export { pgp };

//exporting for shareed use
//one db, shared connection pool
//this should remain default as it is shared across different modules
export default db;
