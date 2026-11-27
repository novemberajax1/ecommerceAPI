import { Router } from "express";
import JWTAuth from "../middleware/jwtmiddleware.js";
//importing default and named exports from js file
import db, { insertOrderitems } from "../database/postgres.js";
import Stripe from "stripe";
import {
  addCartItems,
  removeItems,
  checkShipping,
  inputErrhandle,
} from "../validation/userValidation.js";
import { randomUUID } from "node:crypto";
import express from "express";

const router = Router();
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, {
  apiVersion: "2026-10-28.endive",
}); //API key for accessing stripe services API

//key for verifying wenhook requests from strip to my backend
const endpointsec = process.env.STRIPE_WEBHOOK_SECRET;

//get the entire cart and items, everyhting, index 2 tables
router.get("/carts", JWTAuth, async (req, res) => {
  //join tables
  const user_id = req.auth.userID; //need the id to identify the user cart ,paylod inside the JWT

  //Need  the cart and and cart itemms with details
  //calculate the subtotal of each row and add them together,
  //SUM() is the sum of expressions across all input values
  //return an array of rows
  //query optimizaitons
  //return buyer identiy as well maybe
  //sum ignore NULL values
  //calculate one single total for all items in the cart
  //the over window function preserves indivisual outpout rows
  //so cart total on every row
  const cartDetails = await db.any(
    //take the cart item id and the product id as well
    `SELECT 
    c.cart_id AS cID,
    c.createdat AS cCreatedat, 
    ci.id AS ciID, 
    ci.product_id AS ciPID,  
    ci.quantity AS ciQ,
    ci.created_at ciCreatedat, 
    ci.price AS ciPrice,  
    ci.description AS ciDesc,
    ciQ * ciPrice AS cartItemSubtotal,
    SUM(ciQ * ciPrice) OVER() AS cartTotal
    FROM cart AS c 
    LEFT JOIN cart_items AS ci  
    ON c.cart_id = ci.cart_id 
    WHERE c.user_id = $1`,
    user_id,
  );

  //this checks whether the cart exists
  if (cartDetails.length === 0) {
    return res.status(404).send({
      cart_id: null,
      items: [],
      subtotal: "0.00",
    });
  }

  //LEFT JOIN preservres every row from the left table , even when no row in the right table
  //this checks whether there are items inside the cart as this will happen
  //if there are no cart items, then postgres will populate the right table with null as there is no matching vallue
  //the row will be populated with null values, use product ID in the cart items table to signify that,
  if (cartDetails[0].ciPID === null) {
    return res.status(200).send({
      cart_id: cartDetails[0].cID,
      items: [],
      subtotal: 0,
    });
  }

  //reflect those relationships in JSON appropriate format
  //one cart per user
  //one cart have many items
  const result = {
    //one cart per user
    cart: {
      //cart info
      id: cartDetails[0].cID, //all items habe the same cart ID
      created_at: cartDetails[0].cCreatedat,
      subtotal: cartDetails[0].cartTotal,

      // if the cart is empty , excluding the role with null, taking the row with pid not null
      items: cartDetails
        .filter((detail) => {
          detail.ciPID !== null;
        })
        .map((detail) => ({
          id: detail.ciID,
          product_id: detail.ciPID,
          quantity: detail.ciQ,
          created_at: detail.ciCreatedat,
          price: detail.ciPrice,
          name: detail.ciDesc,
          subtotal: detail.cartItemSubtotal, //subtotal for each individual item
        })),
    },
  };

  //return result
  return res.status(200).json({ result });
});

//add items inside the cart
//need user info in body , users, inset userid and creat cart, insert cart item table
// body data valid -> product -> user cart exists -> add
router.post(
  "/carts/items",
  JWTAuth,
  addCartItems,
  inputErrhandle, //need extra check
  async (req, res) => {
    //the id to identify the user
    const id = req.auth.userID;
    //user requested product and quantity
    const { quantityWanted, pID } = req.body;

    //check whethrre the product exists, active and stock
    //user only add available products
    //and specified amount
    //using bigger or equal to give more flexibility to users
    const productInfo = await db.oneOrNone(
      `SELECT product_id, price, description,stock_quantity 
      FROM products WHERE product_id = $1 
      AND stock_quantity >= $2 
      AND is_active = TRUE`,
      pID,
      quantityWanted,
    );

    //product do not exists
    if (productInfo === null) {
      res.status(404).json({
        error: "Product not found",
      });
    }

    //check if the requested amount is bigger than the eisting quantity
    //the resource state is not as expected, conflicts with the current state of the resource
    //user then can send another requests to buy if stock is replenished
    if (productInfo.stock_quantity < quantityWanted) {
      res.status(409).json({
        error: "Insufficient stock",
        reqStock: quantityWanted, //requested stock
        actualStock: productInfo.stock_quantity, //actual stock
      });
    }

    let cartID;

    //check if user has a cart or not
    const cartExists = await db.oneOrNone(
      "SELECT cart_id FROM cart WHERE user_id = $1 RETURNING cart_id",
      id,
    );

    //cart do not exists
    if (cartExists === null) {
      //create one and returning the new cart id
      const newCart = await db.one(
        "INSERT INTO cart (user_id) VALUES($1) RETURNING cart_id",
        id,
      );
      //new id for new cart, store it in here
      cartID = newCart.cart_id;
    }

    cartID = cartExists.cart_id;

    //insertion , enforced no duplication product items
    const cartItems = await db.one(
      `INSERT INTO cart_items (description,quantity, cart_id, product_id,price) 
    VALUES ($1, $2, $3, $4, $5) 
    RETURNING *`,
      [
        productInfo.description,
        quantityWanted, //user requested quantity
        cartID, //the cart, either new or existing
        productInfo.product_id, //the official product id
        productInfo.price, //the price from products table
      ],
    );

    //items created, return info confirmation
    return res.status(201).json({
      itemsID: cartItems.id,
      description: cartItems.description,
      quantity: cartItems.quantity,
      pID: cartItems.product_id,
      price: cartItems.price,
      createdAt: cartItems.created_at,
    });
  },
);

//which cart item in which cart to remove from
//remove item
router.delete(
  "/cart/items/:cartItemid",
  JWTAuth,
  removeItems,
  inputErrhandle,
  async (req, res) => {
    //get the cartid and cart items id
    const { ciID } = req.params;
    const uID = req.auth.userID; //user identifier

    //index into db, delete from cart
    //check user cart exists
    //you confirm by the cart exits here
    //do a reverse check
    const checkCart = await db.oneOrNone(
      "SELECT cart_id FROM cart WHERE user_id = $1",
      uID,
    );

    //if the cart do not exists
    if (checkCart === null) {
      return res.status(404).send({
        error: "Cart not found",
      });
    }

    //once thougth about checksing the user proviedde cart id
    //with the id retrieved from check cart
    //but that is a lil bit redudnant no ??

    //removal of cart items from cart
    //use the cart_id for identifying the user cart
    //and the id for the cart item
    const deletion = await db.result(
      "DELETE FROM cart_items WHERE id = $1 AND cart_id = $2",
      ciID,
      checkCart.cart_id,
    );

    //resource to be deleted does not exists
    if (deletion.rowCount === 0) {
      return res.status(404).json({
        error: "Item not found",
      });
    }
    // successful deletion
    // deleting something that just has been deleted
    //the state of the sever remains the same even if there are further attempts in deleting the same resource
    //this is more about context
    //tells the client the outcome has been acheived
    //returning 204 treats an already satisfied deletion request as successful
    res.status(204).send();
  },
);

//cart checkout, index into orders database
//check price changes
//final price establish during order creation, the price paid here is where the customer is willing to pay
//change the product stock here
//as this is order establishement
//provide total cost of all items
// create order and order establishement
router.post(
  "/orders",
  JWTAuth,
  checkShipping,
  inputErrhandle,
  async (req, res) => {
    const userid = req.auth.userID;
    //enforce shipping method values in databse as well what is allowed
    const shippingMethod = req.body.shipping; //require validation

    //check if user has a cart
    const checkCart = db.oneOrNone(
      "SELECT cart_id FROM cart WHERE user_id = $1",
      userid,
    );
    if (checkCart === null) {
      res.status(404).json({
        error: "Cart not found",
      });
    }

    //SELECT items from cart, cart items and product
    //ready for inserting the cart items into the order items
    //p.isactive get priceing from active products
    //the price is the current order time south of truth
    //as the order is about to be established
    //is distinct from cmparasion function

    const orderItems = await db.any(
      `SELECT products.price AS pPrice, 
    cart_items.price AS ciPrice,
    cart_items.cart_id AS cicID,
    cart_items.quantity AS ciQuant,
    cart_items.description AS ciDesc,
    cart_items.product_id AS ciPid
    ciPrice IS DISTINCT FROM pPrice AS priceChange
    quantity * pPrice AS linesubtotal
    SUM(ciQuant * pPrice) OVER() AS orderTotal
    FROM cart_items AS ci 
    JOIN products AS p ON p.product_id = ci.product_id
    JOIN cart AS c ON c.cart_id = ci.cart_id
    WHERE c.user_id = $1 AND p.is_active = TRUE`,
      userid,
    );

    //user has no cart items
    if (orderItems.length === 0) {
      return res.status(404).json({
        error: "Cart items not found",
      });
    }

    //returns true immediatelt after a first true is return
    // if it finds an element that satifies the conditoin else false
    const hasPriceChanged = orderItems.some((items) => {
      return items.priceChange;
    });

    //if there are price changes
    //customer need to confirm those changes
    //custom confirms the price from front end, customer must send another http requests to confirm the changes
    //When the clinet confirms, proceed
    //If there is no change then proceed with calculating the total
    //If there is change then send a http response to user
    //Prevents the customer from completing a purchase under terms they haven't explicitly accepted
    //This is a customer purchasing decision, customer need to acknowledge the new price before pYMENT
    //dynamic pricing
    //two prices no longer match
    if (hasPriceChanged) {
      //return 409 as the estimated price in the
      // cart conflict with the current checkout price
      //conflict with the current state of a resource
      //The client made a valid request using iformaiton that has become outdated
      return res.status(409).json({
        error: "Price changed",
        message: "Price has changed for several products, please review",
        items: orderItems.map((items) => ({
          //the prices of products which are changed
          product_id: items.pID,
          quantity: items.quantity,
          cartPrice: items.ciPricem,
          currentPrice: items.pPrice,
          linesubtotal: items.linesubtotal,
          //price change Boolean true or false
          priceChanged: items.priceChange,
        })),
        proposedsubTotal: orderItems[0].orderTotal, //new updated total
      });
    }

    //takke a shipping method from use
    let shipping_cost;

    if (shippingMethod === "standard") {
      shipping_cost = 5; //standard price
    }
    shipping_cost = 10; //express

    //final price including shipping
    //the price here is already accepted by the customer
    //paying the existing or new price
    //now adding the shipping cost as well
    const finalPrice = orderItems[0].orderTotal + shipping_cost;

    //using trsnasaction
    //autoatic commits when suceed, if rehects it.
    // will rollback when an error is thrown
    //need to set isolation level as well, concurrency
    //either succed or failed together
    //using transaction to maintain data consistency

    const orderCreation = await db.tx(async (t) => {
      //transaction context object
      //created order for user
      //this will raise Queryresult error if fail and rollback
      const orderResult = await t.one(
        `INSERT INTO 
       order (user_id, total,shipping,status)
       VALUES($1, $2, $3, $4)
      RETURNING order_id,user_id, total,shipping, status, created_at`,
        [userid, finalPrice, shippingMethod, "pending"],
      );

      //rows to be inserted into order items
      //map each object fromm the cart to and created an order item object and then inset into the order items table
      //an array of established orders
      const finalOrder = orderItems.map((items) => ({
        description: items.ciDesc,
        order_id: orderResult.order_id, //order id to be insertef into order items
        price: items.pPrice, //line item price
        quantity: items.ciQuant, //quantity wanted
        product_id: items.ciPid, // product item id
      }));

      //insert the array of rows into the order items table
      //this will return an array of rows
      //this insertion is returning something and we are using it
      const odrItems = await t.any(insertOrderitems(finalOrder));

      //deduct quantity from the products table based on the user order items
      //bulk update user order products stock quantity
      //update a bunch of product items confirmed from the user
      // use order and order items as it is a confirmed order
      //our decision to deduct stock quanity should be based on this
      //order_id and product_id set unique make sure no duplicates at db level
      const updatedProducts = await t.any(
        `UPDATE products as p SET stock_quantity = p.stock_quantity - oi.quantity
       FROM order_items AS oi 
       JOIN order as o ON o.order_id = oi.id
       WHERE o.user_id = $1
       AND p.id = oi.product_id
       AND p.is_active = TRUE
       AND p.stock_quantity >= oi.quantity
       RETURNING p.id AS pid , p.stock_quantity AS stock`,
        userid,
      );

      //user order not found
      if (updatedProducts.length === 0) {
        return res.status(404).json({
          error: "User cart not found",
        });
      }

      //if not all products are completely updated
      //Check the length of the updated items against the items that the user ordered
      //considering we just inserted the items intot the order items table
      //If this error is thrown, then rollback
      //just checking the length not using the returning values
      if (updatedProducts.length !== odrItems.length) {
        throw new Error("Some products are not updated");
      }

      //return a response order confirmation
      //order id, order status, ordered items, total
      //the transaction resolve with this json response object
      const result = {
        order: {
          //user order info
          //from the order table
          //each user has one order
          user_id: userid, //use it from JWT
          order_id: orderResult.order_id,
          total: orderResult.total,
          Shipping: orderResult.shipping,
          Status: orderResult.status,
          createdAt: orderResult.created_at,
          //all the order items
          items: odrItems.map((items) => ({
            //all the items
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

    //return http response after the transaction has commmited not inside
    //if returning inside and inventory update fails , client will see 201, that will be incorrect
    //confirm order creation
    return res.status(201).json({
      orderCreation,
    });
  },
);

// get user associated order
//think abo;ut access patterns of these queries
//how often they are access
router.get("/orders", JWTAuth, async (req, res) => {
  const userid = req.auth.userID;

  //check if user has this order
  const checkOrder = db.oneOrNone(
    "SELECT order_id FROM order WHERE user_id = $1",
    userid,
  );

  if (!checkOrder) {
    return res.status(404).json({
      error: "Order not found",
    });
  }
  //get user order details
  //return an array of roles
  const orders = await db.any(
    `SELECT 
    o.order_id AS oID, 
    o.total AS oTotal, 
    o.shipping AS oShipping,
    o.status AS oStatus,
    oi.id AS oiID,
    oi.description AS oiDesc, 
    oi.price AS oiPrice,
    oi.quantity AS oiQuant,
    oi.pID AS oiPid
    oi.price * oi.quantity AS oilineSubtotal
    FROM order AS o
    JOIN order_items AS oi ON o.order_id = oi.order_id
    WHERE o.user_id = $1 
    `,
    userid,
  );

  //now rows returned, order items not found
  if (orders.length === 0) {
    return res.status(404).json({
      error: "Order items not found",
    });
  }

  const results = {
    orderID: orders[0].oID,
    total: orders[0].oTotal,
    shipping: orders[0].oShipping,
    status: orders[0].oStatus,
    items: orders.map((order) => ({
      orderItemiD: order.oiID,
      description: order.oiDesc,
      unitPrice: order.oiPrice,
      quantity: order.oiQuant,
      productID: order.oiPid,
      lineSubtotal: order.oilineSubtotal,
    })),
  };

  res.status(200).json({
    results,
  });
});

//get a specific item
router.get("/orders/:id", JWTAuth, async (req, res) => {
  const itemID = req.params.id;
  const userid = req.auth.userID;

  //check if user has this order
  const checkOrder = db.oneOrNone(
    "SELECT order_id FROM order WHERE user_id = $1",
    userid,
  );
  //if no order
  if (!checkOrder) {
    return res.status(404).json({
      error: "Order not found",
    });
  }

  //select itemm by the item id and the order id from the check
  const specificItem = db.oneOrNone(
    "SELECT id, description, price, quantity, product_id FROM order_items WHERE id = $1 AND order_id = $2",
    [itemID, checkOrder.order_id],
  );

  //order exits but requested order item not found
  if (!specificItem) {
    return res.status(404).json({
      error: "Item not found",
    });
  }

  return res.status(200).json({
    odrItemid: specificItem.id,
    productID: specificItem.product_id,
    name: specificItem.description,
    price: specificItem.price,
    quantity: specificItem.quantity,
  });
});

//intiate payment, index into payment table
//create a strip checkout session
router.post("/orders/checkout-session", JWTAuth, async (req, res) => {
  //use userid to identigy order
  const userid = req.auth.userID;

  //retrieve user associated order and order items
  const userOrders = await db.any(
    `SELECT oi.description AS oiDesc,
     oi.price AS oiPrice, 
     oi.quantity AS oiQuant,
     oi.product_id AS oiPid ,
     oi.created_at AS oiCreatedat, 
     o.order_id AS oOrderid,
     o.total AS oTotal
    FROM order_items AS oi 
    JOIN order AS o  ON o.order_id = oi.id
    WHERE o.user_id = $1`,
    userid,
  );

  //if no order
  if (userOrders.length === 0) {
    return res.status(404).json({
      error: "Order not found",
    });
  }

  //insert a payment record into the payments table first
  //intiated a payment attempt
  //this will reject with query result error if any error
  const payment = db.one(
    "INSERT INTO PAYMENTS (order_id, user_id, status,total) VALUES($1,$2,$3,$4) RETURNING id, order_id",
    [userOrders.oOrderid, userid, "initiated", userOrders.oTotal],
  );

  // map it to stripe api defined schema
  //maybe add adjustable quantity during checkout ltr
  const lineItems = userOrders.map((items) => ({
    price_data: {
      currency: "usd",
      unit_amount: items.oiPrice, //price per product
      product: items.oiPid, //product id
      product_data: {
        name: items.oiDesc, //productt name
      },
    },
    quantity: items.oiQuant, //quantity requested from client
    metadata: {
      payment_id: payment.id, //payment id to identify; payment
      order_id: payment.order_id, // order id to  identigy order
      createdAt: items.oiCreatedat, //item creation date
    },
  }));

  //Create stripe checkout session
  //session instance
  const session = await stripe.checkout.sessions.create(
    {
      //items that the user bought, need to index db
      mode: "payment", //one time payments
      client_reference_id: payment.order_id, //order id to reference the checkout session
      line_items: lineItems,

      //if payment success, this page will be returned to user
      success_url: `https://${process.env.HOST}/success.html`,
      //cancel order
      cancel_url: `https://${process.env.HOST}/cancel.html`,
    },
    {
      //if the first request failed
      //the API re executes with the same key and returns a new response
      //same key -> idempotent
      //same key + same requests parameters = same operation
      idempotencyKey: randomUUID,
    },
  );

  //UPDATE payment status to pending when a checkout session is created
  //also store the sessio id string in the payments table to associate with stripe, unique identifier
  //the session is stored after the checkout session is created
  await db.none(
    "UPDATE payments SET status = $1, stripe_session_id = $2 WHERE user_id = $3 AND order_id = $4",
    ["pending", session.id, userid, userOrders.oOrderid],
  );

  //redirect the customer to stripe checkout page
  //customer deals with stripe
  res.redirect(303, session.url);
});

//user exprss webhook to verify payment
//Stripe initiates an HTTP request to my backend when an event occurs, it disregards what happens to the user browser
//The webhook does not require the browser to remain open or visit the succes page
//the browser redirect helps the customer understand what happened
//the webhook helps my backend maintain a trustworthy record independently of the browser
router.post(
  "/webhooks/stripe",
  //parses incoming req with content type of (application/json) into a buffer
  express.raw({ type: "application/json" }),
  async (req, res) => {
    //read the even notification
    let notification;

    //get signature sent by stripe
    const signature = req.header["stripe-signature"];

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
    if ((notification.type = "v1.checkout.session.completed")) {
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
          //rejects with Queryresults error and rollback
          await t.none(
            "UPDATE PAYMENTS SET status = 'paid' WHERE stripe_session_id = $1 AND id = $2",
            [session.id, session.metadata.payment_id],
          );

          //update order status, identify order by userid
          //will reject with query results error and rollback
          await t.none(
            "UPDATE order SET status = 'fufilled' WHERE order_id = $1",
            //this references the associated order
            [session.client_reference_id],
          );
        });
      }
    }

    //update payment status paid and order status confirmed  based on session id
    res.sendStatus(200);
  },
);
//only one default export per module
//when importing in the app file, the name written for a default import is a local binding name chosen,
//not an export name that mst be matched
export default router;
