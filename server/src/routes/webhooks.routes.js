import express from "express";
//user exprss webhook to verify payment
//Stripe initiates an HTTP request to my backend when an event occurs, it disregards what happens to the user browser
//The webhook does not require the browser to remain open or visit the succes page
//the browser redirect helps the customer understand what happened
//the webhook helps my backend maintain a trustworthy record independently of the browser

const router = express.Router();
router.post(
  "/stripe",
  //parses incoming req with content type of (application/json) into a buffer
  express.raw({ type: "application/json" }),
  async (req, res) => {
    //read the even notification
    let notification;
    //buffer verify
    console.log(Buffer.isBuffer(req.body));
    //get signature sent by stripe
    const signature = req.headers["stripe-signature"];

    //verify signatre and parse notification
    //converts the HTTP payload into a notification object
    //event verification from stripe
    notification = stripe.parseEventNotification(
      req.body,
      signature,
      //the secret to sign the webhook
      endpointsec,
    );

    //check the event type
    //if check out session completed
    if (notification.type === "v1.checkout.session.completed") {
      //fetch the object to see what change inside the object
      //contain basic infomation about what happened

      const session = await notification.fetchRelatedObject(); //retrieve the checkout session object, show what changes
      //show checkout session associated info
      console.log(`Session id: ${session.id}`);
      //either paid, unpaid, or no payment rewuired
      console.log(`Payment status: ${session.payment_status}`);
      //setted when creating the checkout session
      console.log(`Order id: ${session.client_reference_id}`);

      //if paid fufill customer order
      //clear the cart as checkout sicceeds
      if (session.payment_status === "paid") {
        //identify the associated checkout session
        console.log("Payment confirmed for:", session.id);

        //perform updates
        //transaction in updating status in order and payments, so if one fail we roll back changes
        //Maintain data consistency
        //if not transacton, one might be paid but the order is still pending
        //atomicity, commit or rollback together
        await db.tx(async (t) => {
          //update the payment status to paid
          //session id is the checkout session object id
          //exactly identify which payment
          const paymentStatus = "paid";
          const paymentUpdate = await t.result(
            "UPDATE PAYMENTS SET status = $1 WHERE stripe_session_id = $2 AND id = $3",
            [paymentStatus, session.id, session.metadata.payment_id],
          );

          //! if no row where updated
          if (paymentUpdate.rowCount === 0) {
            throw new Error("Payment not found");
          }

          //update order status, identify order by userid
          const orderStatus = "fufilled";
          await t.none(
            "UPDATE order SET status = $1 WHERE order_id = $2",
            //this references the associated order
            [orderStatus, session.client_reference_id],
          );
        });
      }
    }

    //update payment status paid and order status confirmed  based on session id
    res.sendStatus(200);
  },
);

export default router;
