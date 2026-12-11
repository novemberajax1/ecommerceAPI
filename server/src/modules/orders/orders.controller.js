import db from "../../database/postgres.js";
import { groupOrders } from "./groupOrder.js";
import { createOrder } from "./orders.service.js";

export async function createOrderHandler(req, res) {
  const userid = req.auth.userID;
  const { shipping } = req.body;

  let orderCreation;

  try {
    // All database operations must succeed together.
    // Throwing an error causes the transaction to roll back.

    orderCreation = await createOrder(userid, shipping);
  } catch (err) {
    // The transaction has already rolled back.
    // Handle expected business errors.

    if (err.orderStatus) {
      return res.status(err.orderStatus).json({
        error: err.message,
        ...(err.details ? { details: err.details } : {}),
      });
    }

    // Forward unexpected errors to the global error handler
    // through Express 5's asynchronous error handling.

    throw err;
  }

  // Only send the HTTP response after the transaction commits.

  return res.status(201).json({
    orderCreation,
  });
}

export async function getOrders(req, res) {
  const userid = req.auth.userID;

  // Retrieve all orders and their associated items.
  // Restrict the query to the authenticated user.

  const orders = await db.any(
    `SELECT
      o.order_id AS "oID",
      o.total AS "oTotal",
      o.shipping AS "oShipping",
      o.status AS "oStatus",
      oi.id AS "oiID",
      oi.description AS "oiDesc",
      oi.price AS "oiPrice",
      oi.quantity AS "oiQuant",
      oi.product_id AS "oiPid",
      oi.price * oi.quantity AS "lineSubtotal"
    FROM "order" AS o
    JOIN order_items AS oi
      ON o.order_id = oi.order_id
    WHERE o.user_id = $1
    ORDER BY o.order_id, oi.id`,
    [userid],
  );

  // Transform the flat SQL result into nested order objects.

  return res.status(200).json({
    results: groupOrders(orders),
  });
}

export async function getOrder(req, res) {
  const orderID = req.params.id;
  const userid = req.auth.userID;

  // Retrieve a specific order belonging to the authenticated user.

  const specificOrder = await db.any(
    `SELECT
      o.order_id AS "oID",
      o.total AS "oTotal",
      o.shipping AS "oShipping",
      o.status AS "oStatus",
      oi.id AS "oiID",
      oi.description AS "oiDesc",
      oi.price AS "oiPrice",
      oi.quantity AS "oiQuant",
      oi.product_id AS "oiPid",
      oi.price * oi.quantity AS "lineSubtotal"
    FROM "order" AS o
    JOIN order_items AS oi
      ON o.order_id = oi.order_id
    WHERE o.user_id = $1
      AND o.order_id = $2
    ORDER BY oi.id`,
    [userid, orderID],
  );

  if (specificOrder.length === 0) {
    return res.status(404).json({
      error: "Order not found",
    });
  }

  const order = groupOrders(specificOrder);

  return res.status(200).json(order);
}
