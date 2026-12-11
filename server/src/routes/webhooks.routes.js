import express from "express";
import stripe from "../services/stripe.js";
import db from "../database/postgres.js";

const router = express.Router();

const endpointsec = process.env.STRIPE_WEBHOOK_SECRET;

router.post(
  "/stripe",
  express.raw({ type: "application/json" }),
  async (req, res) => {
    let notification;

    // Retrieve the signature sent by Stripe
    const signature = req.headers["stripe-signature"];

    // Verify the signature and parse the notification
    try {
      notification = stripe.parseEventNotification(
        req.body,
        signature,
        endpointsec,
      );
    } catch (error) {
      console.error("Webhook verification failed:", error.message);

      return res.status(400).json({
        error: "Invalid webhook signature or payload",
      });
    }

    try {
      // Handle completed checkout and delayed payment success
      if (
        notification.type === "v1.checkout.session.completed" ||
        notification.type === "v1.checkout.session.async_payment_succeeded"
      ) {
        // Retrieve the current Checkout Session from Stripe
        const session = await notification.fetchRelatedObject();

        console.log(`Session ID: ${session.id}`);
        console.log(`Payment status: ${session.payment_status}`);
        console.log(`Order ID: ${session.client_reference_id}`);

        // Only process confirmed payments
        if (session.payment_status === "paid") {
          const paymentID = session.metadata?.payment_id;
          const orderID = session.metadata?.order_id;

          // Update payment and order atomically
          await db.tx(async (t) => {
            // Retrieve and lock the associated payment record
            const payment = await t.oneOrNone(
              `SELECT id, order_id, status, total, stripe_session_id
               FROM payments
               WHERE id = $1
               FOR UPDATE`,
              [paymentID],
            );

            if (!payment) {
              throw new Error("Payment not found");
            }

            // Verify that the payment belongs to the order
            if (String(payment.order_id) !== String(orderID)) {
              throw new Error("Payment order mismatch");
            }

            // Prevent duplicate payment processing
            if (payment.status === "paid") {
              return;
            }

            // Validate the current payment state
            if (!["initiated", "pending"].includes(payment.status)) {
              throw new Error("Invalid payment state");
            }

            // Update payment status and persist session ID
            const paymentStatus = "paid";

            const paymentUpdate = await t.result(
              `UPDATE payments
               SET status = $1,
                   stripe_session_id = $2
               WHERE id = $3`,
              [paymentStatus, session.id, paymentID],
            );

            if (paymentUpdate.rowCount !== 1) {
              throw new Error("Payment update failed");
            }

            // Update the associated order
            const orderStatus = "fulfilled";

            const orderUpdate = await t.result(
              `UPDATE "order"
               SET status = $1
               WHERE order_id = $2
                 AND status = 'pending'`,
              [orderStatus, payment.order_id],
            );

            if (orderUpdate.rowCount !== 1) {
              throw new Error("Order update failed");
            }
          });

          console.log("Payment processed:", session.id);
        }
      }

      // Acknowledge successful event processing
      return res.sendStatus(200);
    } catch (error) {
      console.error("Webhook processing failed:", error.message);

      // Allow Stripe to retry delivery
      return res.sendStatus(500);
    }
  },
);

export default router;
