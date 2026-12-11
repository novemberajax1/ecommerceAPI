import db from "../../database/postgres.js";
import { validate as uuidValidate } from "uuid";
import Decimal from "decimal.js";
import stripe from "./stripe.js";

export async function createCheckoutSession(req, res) {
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
}
