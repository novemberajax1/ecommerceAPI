import { Router } from "express";
import JWTAuth from "../middleware/jwtmiddleware.js";
import db, { insertOrderitems } from "../database/postgres.js";
import { validate as uuidValidate } from "uuid";
import { groupOrders } from "../helpers/groupOrder.js";
import { getOrderValidation } from "../validation/orderValidation.js";
import Decimal from "decimal.js";
import stripe from "../services/stripe.js";

import {
  addCartItems,
  removeItems,
  checkShipping,
  inputErrhandle,
} from "../validation/userValidation.js";

const router = Router();

// ==================================================
// GET CART AND CART ITEMS
// ==================================================

router.get("/carts", JWTAuth, async (req, res) => {
  const user_id = req.auth.userID;

  // LEFT JOIN preserves the cart even when it has no items.
  // The window function calculates the cart total while
  // preserving individual cart item rows.

  const cartDetails = await db.any(
    `SELECT 
      c.cart_id AS "cID",
      c.createdat AS "cCreatedat",
      ci.id AS "ciID",
      ci.product_id AS "ciPID",
      ci.quantity AS "ciQ",
      ci.created_at AS "ciCreatedat",
      ci.price AS "ciPrice",
      ci.description AS "ciDesc",
      ci.quantity * ci.price AS "lineSubtotal",
      COALESCE(
        SUM(ci.quantity * ci.price) OVER(),
        0
      ) AS "cartTotal"
    FROM cart AS c
    LEFT JOIN cart_items AS ci
      ON c.cart_id = ci.cart_id
    WHERE c.user_id = $1
    ORDER BY ci.id`,
    [user_id],
  );

  // Cart does not exist
  if (cartDetails.length === 0) {
    return res.status(404).send({
      cart_id: null,
      items: [],
      subtotal: "0.00",
    });
  }

  // Construct the cart and its associated items.
  // The filter excludes the NULL row produced by an empty cart.

  const result = {
    cart: {
      id: cartDetails[0].cID,
      created_at: cartDetails[0].cCreatedat,
      subtotal: cartDetails[0].cartTotal,

      items: cartDetails
        .filter((detail) => {
          return detail.ciPID !== null;
        })
        .map((detail) => ({
          id: detail.ciID,
          product_id: detail.ciPID,
          quantity: detail.ciQ,
          created_at: detail.ciCreatedat,
          price: detail.ciPrice,
          name: detail.ciDesc,
          subtotal: detail.lineSubtotal,
        })),
    },
  };

  return res.status(200).json({ result });
});

// ==================================================
// ADD CART ITEMS
// ==================================================

router.post(
  "/carts/items",
  JWTAuth,
  addCartItems,
  inputErrhandle,
  async (req, res) => {
    const id = req.auth.userID;
    const { quantity, pID } = req.body;

    // Retrieve the product and verify that it is active.

    const productInfo = await db.oneOrNone(
      `SELECT 
        product_id,
        price,
        description,
        stock_quantity
      FROM products
      WHERE product_id = $1
        AND is_active = TRUE`,
      [pID],
    );

    // Product does not exist or is inactive

    if (!productInfo) {
      return res.status(404).json({
        error: "Product not found",
      });
    }

    // Check the requested quantity against current stock.

    if (productInfo.stock_quantity < quantity) {
      return res.status(409).json({
        error: "Insufficient stock",
        reqStock: quantity,
        actualStock: productInfo.stock_quantity,
      });
    }

    // One user can have only one cart.
    // Skip insertion if a cart already exists.

    let cart = await db.oneOrNone(
      `INSERT INTO cart (user_id)
       VALUES($1)
       ON CONFLICT (user_id) DO NOTHING
       RETURNING cart_id`,
      [id],
    );

    // Retrieve the existing cart if insertion was skipped.

    if (!cart) {
      cart = await db.one(
        `SELECT cart_id
         FROM cart
         WHERE user_id = $1`,
        [id],
      );
    }

    const cartID = cart.cart_id;

    // Insert the product into the cart.
    // Prevent duplicate products within the same cart.

    const cartItems = await db.oneOrNone(
      `INSERT INTO cart_items AS ci (
        description,
        quantity,
        cart_id,
        product_id,
        price
      )
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (cart_id, product_id) DO NOTHING
      RETURNING 
        ci.id,
        ci.description,
        ci.quantity,
        ci.cart_id,
        ci.product_id,
        ci.price,
        ci.created_at`,
      [
        productInfo.description,
        quantity,
        cartID,
        productInfo.product_id,
        productInfo.price,
      ],
    );

    // Insertion was skipped because the product already exists.

    if (!cartItems) {
      return res.status(409).json({
        error: "Product already exists in cart",
      });
    }

    return res.status(201).json({
      cartid: cartItems.cart_id,
      itemsID: cartItems.id,
      description: cartItems.description,
      quantity: cartItems.quantity,
      pID: cartItems.product_id,
      price: cartItems.price,
      createdAt: cartItems.created_at,
    });
  },
);

// ==================================================
// REMOVE CART ITEMS
// ==================================================

router.delete(
  "/carts/items/:ciID",
  JWTAuth,
  removeItems,
  inputErrhandle,
  async (req, res) => {
    const { ciID } = req.params;
    const uID = req.auth.userID;

    // Retrieve the authenticated user's cart.

    const checkCart = await db.oneOrNone(
      `SELECT cart_id
       FROM cart
       WHERE user_id = $1`,
      [uID],
    );

    if (!checkCart) {
      return res.status(404).json({
        error: "Cart not found",
      });
    }

    // Delete using both the cart item ID and the user's cart ID.
    // This prevents users from deleting another user's items.

    const deletion = await db.result(
      `DELETE FROM cart_items
       WHERE id = $1
         AND cart_id = $2`,
      [ciID, checkCart.cart_id],
    );

    if (deletion.rowCount === 0) {
      return res.status(404).json({
        error: "Item not found",
      });
    }

    return res.status(204).end();
  },
);

// ==================================================
// CREATE ORDER
// ==================================================

router.post(
  "/orders",
  JWTAuth,
  checkShipping,
  inputErrhandle,
  async (req, res) => {
    const userid = req.auth.userID;
    const { shipping } = req.body;

    let orderCreation;

    try {
      // All database operations must succeed together.
      // Throwing an error causes the transaction to roll back.

      orderCreation = await db.tx(async (t) => {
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

        // Determine the shipping cost.
        // All monetary amounts are represented in cents.

        let shipping_cost;

        if (shipping === "standard") {
          shipping_cost = 500;
        } else if (shipping === "express") {
          shipping_cost = 1000;
        } else {
          throw Object.assign(new Error("Invalid shipping method"), {
            orderStatus: 400,
          });
        }

        const finalPrice = orderTotal.plus(shipping_cost);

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
  },
);

// ==================================================
// GET ALL USER ORDERS
// ==================================================

router.get("/orders", JWTAuth, async (req, res) => {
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
});

// ==================================================
// GET SPECIFIC USER ORDER
// ==================================================

router.get(
  "/orders/:id",
  JWTAuth,
  getOrderValidation,
  inputErrhandle,
  async (req, res) => {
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
  },
);

// ==================================================
// CREATE STRIPE CHECKOUT SESSION
// ==================================================

router.post("/orders/checkout-session", JWTAuth, async (req, res) => {
  const userid = req.auth.userID;

  const { orderID } = req.body ?? {};

  // Validate the BIGINT identifier without converting it
  // to a JavaScript number.

  if (typeof orderID !== "string" || !/^[1-9]\d*$/.test(orderID)) {
    return res.status(400).json({
      error: "Invalid order ID",
    });
  }

  // Retrieve the client-generated idempotency key.
  // The client must reuse this key when retrying the same operation.

  const idempotenceyKey = req.get("Idempotency-Key");

  if (!idempotenceyKey) {
    return res.status(400).json({
      error: "Key required",
    });
  }

  if (!uuidValidate(idempotenceyKey)) {
    return res.status(400).json({
      error: "Invalid Key",
    });
  }

  // Retrieve the order and its items.
  // Verify that the authenticated user owns the order.

  const userOrders = await db.any(
    `SELECT
        oi.description AS "oiDesc",
        oi.price AS "oiPrice",
        oi.quantity AS "oiQuant",
        oi.product_id AS "oiPid",
        oi.created_at AS "oiCreatedat",
        o.order_id AS "oOrderid",
        o.total AS "oTotal",
        o.status AS "oStatus"
      FROM order_items AS oi
      JOIN "order" AS o
        ON o.order_id = oi.order_id
      WHERE o.user_id = $1
        AND o.order_id = $2
      ORDER BY oi.id`,
    [userid, orderID],
  );

  if (userOrders.length === 0) {
    return res.status(404).json({
      error: "Order not found",
    });
  }

  // Only pending orders are eligible for payment.

  if (userOrders[0].oStatus !== "pending") {
    return res.status(409).json({
      error: "Order is no longer eligible for checkout",
    });
  }

  // Transform the stored order items into Stripe line items.
  // Stripe requires integer amounts in the smallest currency unit.

  const lineItems = userOrders.map((items) => {
    const price = new Decimal(items.oiPrice);
    const quantity = Number(items.oiQuant);

    if (
      !price.isFinite() ||
      !price.isInteger() ||
      price.isNegative() ||
      !Number.isInteger(quantity) ||
      quantity <= 0
    ) {
      throw new Error("Invalid stored order item");
    }

    return {
      price_data: {
        currency: "usd",
        unit_amount: price.toNumber(),

        product_data: {
          name: items.oiDesc,
        },
      },

      quantity,
    };
  });

  // Calculate the subtotal from the stored order items.

  const itemsTotal = userOrders.reduce((total, item) => {
    return total.plus(new Decimal(item.oiPrice).times(item.oiQuant));
  }, new Decimal(0));

  // Retrieve the total that was persisted during order creation.

  const expectedTotal = new Decimal(userOrders[0].oTotal);

  // Derive the original shipping cost from the stored order total.
  // Do not use current shipping prices for an existing order.

  const shippingCost = expectedTotal.minus(itemsTotal);

  if (
    !expectedTotal.isFinite() ||
    !expectedTotal.isInteger() ||
    !shippingCost.isInteger() ||
    shippingCost.isNegative()
  ) {
    throw new Error("Invalid stored order total");
  }

  // Include shipping in Stripe's payment total.

  if (shippingCost.gt(0)) {
    lineItems.push({
      price_data: {
        currency: "usd",
        unit_amount: shippingCost.toNumber(),

        product_data: {
          name: "Shipping",
        },
      },

      quantity: 1,
    });
  }

  // Create a local payment record before calling Stripe.
  // This persists the payment attempt and its idempotency key.

  const status = "initiated";

  let payment = await db.oneOrNone(
    `INSERT INTO payments (
        order_id,
        user_id,
        status,
        total,
        client_idempotency_key
      )
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT DO NOTHING
      RETURNING
        id,
        order_id,
        status,
        stripe_session_id,
        total`,
    [
      userOrders[0].oOrderid,
      userid,
      status,
      userOrders[0].oTotal,
      idempotenceyKey,
    ],
  );

  // If insertion was skipped, retrieve the existing payment attempt.

  if (!payment) {
    payment = await db.oneOrNone(
      `SELECT
          id,
          order_id,
          status,
          stripe_session_id,
          total
        FROM payments
        WHERE user_id = $1
          AND client_idempotency_key = $2`,
      [userid, idempotenceyKey],
    );
  }

  // A different idempotency key for the same order conflicts
  // with the UNIQUE(order_id) database constraint.

  if (!payment) {
    return res.status(409).json({
      error: "A payment attempt already exists for this order",
    });
  }

  // Prevent the reuse of an idempotency key for another order.

  if (String(payment.order_id) !== String(orderID)) {
    return res.status(409).json({
      error: "Idempotency Key belongs to another order",
    });
  }

  // Prevent completed or otherwise ineligible payments
  // from restarting the checkout process.

  if (!["initiated", "pending"].includes(payment.status)) {
    return res.status(409).json({
      error: "Payment is no longer eligible for checkout",
    });
  }

  // Derive a stable Stripe idempotency key from the local payment ID.
  // Retries of the same payment use the same Stripe key.

  const stripeKey = `checkout-payment-${payment.id}`;

  // Verify that the payment amount matches the stored order total.

  if (!expectedTotal.eq(payment.total)) {
    throw new Error("Payment total does not match order total");
  }

  let session;

  // Retrieve an existing session if one has already been recorded.

  if (payment.stripe_session_id) {
    session = await stripe.checkout.sessions.retrieve(
      payment.stripe_session_id,
    );
  } else {
    // If the local payment does not contain a Stripe session ID,
    // create or retry session creation using the stable Stripe key.

    session = await stripe.checkout.sessions.create(
      {
        mode: "payment",

        client_reference_id: String(payment.order_id),

        line_items: lineItems,

        metadata: {
          payment_id: String(payment.id),
          order_id: String(payment.order_id),
        },

        success_url: `https://${process.env.HOST}/success.html`,

        cancel_url: `https://${process.env.HOST}/cancel.html`,
      },
      {
        idempotencyKey: stripeKey,
      },
    );
  }

  // Persist the Stripe session ID and update payment status.
  // The conditions prevent an already-paid payment from being
  // changed back to pending.

  const paymentUpdate = await db.result(
    `UPDATE payments
       SET
         status = $1,
         stripe_session_id = $2
       WHERE id = $3
         AND status IN ('initiated', 'pending')
         AND (
           stripe_session_id IS NULL
           OR stripe_session_id = $2
         )`,
    ["pending", session.id, payment.id],
  );

  // Ensure that the payment was still eligible for updating.

  if (paymentUpdate.rowCount !== 1) {
    return res.status(409).json({
      error: "Payment is no longer eligible for checkout",
    });
  }

  // Prevent redirection to an expired or completed session.

  if (session.status !== "open" || !session.url) {
    return res.status(409).json({
      error: "Checkout session is no longer active",
    });
  }

  // Redirect the customer to Stripe Checkout.

  return res.redirect(303, session.url);
});

export default router;
