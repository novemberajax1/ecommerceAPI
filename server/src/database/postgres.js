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

//define columns
//define the schema
const orderItemColumns = new pgp.helpers.ColumnSet(
  //the columns to be included in the insertion
  ["order_id", "product_id", "quantity", "price", "description"],
  {
    table: "order_items", //the table name
  },
);

//insertion function
//named export
export function insertOrderitems(items) {
  //query
  return (
    pgp.helpers.insert(items, orderItemColumns) +
    "RETURNING id, description,price," +
    "created_at, quantity, product_id"
  );
}

//exporting for shareed use
//one db, shared connection pool
//this should remain default as it is shared across different modules
export default db;
