import { pgp } from "../../database/postgres.js";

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
