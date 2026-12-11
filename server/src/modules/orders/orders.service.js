import db from "../../database/postgres.js";
import Decimal from "decimal.js";
import { insertOrderitems } from "./orders.repository.js";

// One transaction owns order creation, stock decrement and cart clearing.
export async function createOrder(userid, shipping) {
  return db.tx(async (t) => {
    // Lock the user's cart for the duration of the transaction.

    const cart = await t.oneOrNone(
      `SELECT cart_id
       FROM cart
       WHERE user_id = $1
       FOR UPDATE`,
      [userid],
    );

    if (!cart) {
      throw Object.assign(new Error("Cart not found"), {
        orderStatus: 404,
      });
    }

    // Retrieve the cart items and their current product prices.
    // Lock both product and cart item rows.
    // Do not silently exclude inactive products.

    const orderItems = await t.any(
      `SELECT
        p.price AS "pPrice",
        p.is_active AS "isActive",
        ci.price AS "ciPrice",
        ci.cart_id AS "cicID",
        ci.quantity AS "ciQuant",
        ci.description AS "ciDesc",
        ci.product_id AS "ciPid",
        ci.price IS DISTINCT FROM p.price AS "priceChanged",
        ci.quantity * ci.price AS "lineSubtotal",
        ci.quantity * p.price AS "currentLineSubtotal"
      FROM cart_items AS ci
      JOIN products AS p
        ON p.product_id = ci.product_id
      WHERE ci.cart_id = $1
      ORDER BY p.product_id
      FOR UPDATE OF p, ci`,
      [cart.cart_id],
    );

    // Cart contains no items.

    if (orderItems.length === 0) {
      throw Object.assign(new Error("Cart is empty"), { orderStatus: 409 });
    }

    // Check whether any product has become inactive.

    const hasInactiveProduct = orderItems.some((item) => {
      return !item.isActive;
    });

    if (hasInactiveProduct) {
      throw Object.assign(new Error("Product unavailable"), {
        orderStatus: 409,
      });
    }

    // Calculate the order subtotal using current product prices.
    // Decimal avoids ordinary floating-point arithmetic errors.

    const orderTotal = orderItems.reduce(
      (total, item) => total.plus(item.currentLineSubtotal),
      new Decimal(0),
    );

    // Check whether any product price has changed
    // since the product was added to the cart.

    const hasPriceChanged = orderItems.some((items) => {
      return items.priceChanged;
    });

    if (hasPriceChanged) {
      throw Object.assign(new Error("Price changed"), {
        orderStatus: 409,

        details: {
          message: "Changes in price",

          items: orderItems.map((items) => ({
            product_id: items.ciPid,
            quantity: items.ciQuant,
            cartPrice: items.ciPrice,
            currentPrice: items.pPrice,
            linesubtotal: items.lineSubtotal,
            currentLineSubtotal: items.currentLineSubtotal,
            priceChanged: items.priceChanged,
          })),

          proposedSubtotal: orderTotal.toString(),
        },
      });
    }
    t;
    // Determine the shipping cost.
    // All monetary amounts are represented in cents.

    let shipping_cost;

    if (shipping === "standard") {
      shipping_cost = 10;
    } else if (shipping === "express") {
      shipping_cost = 40;
    } else {
      throw Object.assign(new Error("Invalid shipping method"), {
        orderStatus: 400,
      });
    }

    const finalPrice = orderTotal.plus(shipping_cos);

    // Create the order with a pending payment status.

    const status = "pending";

    const orderResult = await t.one(
      `INSERT INTO "order" (
        user_id,
        total,
        shipping,
        status
      )
      VALUES ($1, $2, $3, $4)
      RETURNING
        order_id,
        user_id,
        total,
        shipping,
        status,
        created_at`,
      [userid, finalPrice.toString(), shipping, status],
    );

    // Transform cart items into order items.
    // Store the product prices at the time of order creation.

    const finalOrder = orderItems.map((items) => ({
      description: items.ciDesc,
      order_id: orderResult.order_id,
      price: items.pPrice,
      quantity: items.ciQuant,
      product_id: items.ciPid,
    }));

    // Bulk insert order items using the existing helper.

    const insertedItems = await t.any(insertOrderitems(finalOrder));

    // Ensure every intended order item was inserted.

    if (insertedItems.length !== finalOrder.length) {
      throw new Error("Some order items were not inserted");
    }

    // Decrement product inventory.
    // The stock condition prevents inventory from becoming negative.

    const updatedProducts = await t.any(
      `UPDATE products AS p
       SET stock_quantity =
           p.stock_quantity - oi.quantity
       FROM order_items AS oi
       WHERE oi.order_id = $1
         AND p.product_id = oi.product_id
         AND p.is_active = TRUE
         AND p.stock_quantity >= oi.quantity
       RETURNING
         p.product_id AS pid,
         p.stock_quantity AS stock`,
      [orderResult.order_id],
    );

    // Every ordered product must have its inventory updated.
    // Otherwise, roll back the entire transaction.

    if (updatedProducts.length !== insertedItems.length) {
      throw Object.assign(
        new Error("Unavailable product or insufficient stock"),
        { orderStatus: 409 },
      );
    }

    // Clear the user's cart after successful order creation
    // and inventory adjustment.

    const clearCart = await t.result(
      `DELETE FROM cart_items
       WHERE cart_id = $1`,
      [cart.cart_id],
    );

    if (clearCart.rowCount === 0) {
      throw new Error("Cart items could not be cleared");
    }

    // Ensure the number of deleted cart items matches
    // the number of items used to create the order.

    if (clearCart.rowCount !== orderItems.length) {
      throw new Error("Cart items could not be cleared");
    }

    // Construct the order confirmation.
    // Return the result from the transaction, not an HTTP response.

    const result = {
      order: {
        user_id: userid,
        order_id: orderResult.order_id,
        total: orderResult.total,
        Shipping: orderResult.shipping,
        Status: orderResult.status,
        createdAt: orderResult.created_at,

        items: insertedItems.map((items) => ({
          orderItemsid: items.id,
          productID: items.product_id,
          description: items.description,
          price: items.price,
          createdAt: items.created_at,
          quantity: items.quantity,
        })),
      },
    };

    return result;
  });
}
