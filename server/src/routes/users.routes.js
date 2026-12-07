import { Router } from "express";
import JWTAuth from "../middleware/jwtmiddleware.js";
//importing default and named exports from js file
import db, { insertOrderitems } from "../src/database/postgres.js";
import { v4 as uuidv4 } from "uuid";
import { groupOrders } from "../../../helpers/groupOrder.js";
import Decimal from "decimal.js";
import Stripe from "stripe";
import {
  addCartItems,
  removeItems,
  checkShipping,
  inputErrhandle,
} from "../validation/userValidation.js";
import express from "express";
import { check } from "express-validator";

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

  //an alias assigned to a column can't be referenced by another expression in the select list
  //The alias comes into existence as a label on the output column when the select list is evaluated
  //that is why when you use alias and using those alias it will end up in error and the logical order processing of sql clause
  //The visible names are the input columns and nothing else
  //the expression is computed from the input row and the alias is then attached to its result as a name
  //changed the expression of line subtotal and cart Total as if we are using the alias, it is only available in the output column
  //the most relevant visible columns for this calculation is ci.price and ci.quantity
  const cartDetails = await db.any(
    //take the cart item id and the product id as well
    `SELECT 
    c.cart_id AS "cID",
    c.createdat AS "cCreatedat", 
    ci.id AS "ciID", 
    ci.product_id AS "ciPID",  
    ci.quantity AS "ciQ",
    ci.created_at "ciCreatedat", 
    ci.price AS "ciPrice",  
    ci.description AS "ciDesc",
    ci.quantity * ci.price AS "lineSubtotal", 
    SUM(ci.quantity * ci.price) OVER() AS "cartTotal"
    FROM cart AS c 
    LEFT JOIN cart_items AS ci  
    ON c.cart_id = ci.cart_id 
    WHERE c.user_id = $1`,
    [user_id],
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
        //output non null rows
        .filter((detail) => {
          return detail.ciPID !== null; //return non null roles
        })
        //implicit return
        //the () starts an expression context,the {} inside is an object literal
        .map((detail) => ({
          id: detail.ciID,
          product_id: detail.ciPID,
          quantity: detail.ciQ,
          created_at: detail.ciCreatedat,
          price: detail.ciPrice,
          name: detail.ciDesc,
          subtotal: detail.lineSubtotal, //subtotal for each individual item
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
    const { quantity, pID } = req.body;

    //check whethrre the product exists, active and stock
    //user only add available products
    //and specified amount
    //the user requested amount can be equal to the current product stock or
    //the user requested amount is smaller or bigger than the current stock

    const productInfo = await db.oneOrNone(
      `SELECT product_id, price, description,stock_quantity 
      FROM products 
      WHERE product_id = $1 
      AND stock_quantity >= $2 
      AND is_active = TRUE`,
      [pID, quantity],
    );

    //product do not exists
    if (!productInfo) {
      return res.status(404).json({
        error: "Product not found",
      });
    }

    //check if the requested amount is bigger than the eisting quantity
    //the resource state is not as expected, conflicts with the current state of the resource
    //user then can send another requests to buy if stock is replenished
    if (productInfo.stock_quantity < quantity) {
      res.status(409).json({
        error: "Insufficient stock",
        reqStock: quantity, //requested stock
        actualStock: productInfo.stock_quantity, //actual stock
      });
    }

    let cartID;

    //check if user has a cart or not
    //RETURNING are not suitable in select
    const cartExists = await db.oneOrNone(
      "SELECT cart_id FROM cart WHERE user_id = $1",
      id,
    );

    //cart do not exists
    //if a user does not have a cart , then we create a cart
    //then we attempt to create another cart for the user, but now the cart existsted for the user
    //so we use the existing cart id instead of creating aothe cart
    //the userid is unique constrained in the db to avoid making duplicates carts for one user
    if (!cartExists) {
      //create one and returning the new cart id
      const newCart = await db.one(
        "INSERT INTO cart (user_id) VALUES($1) RETURNING cart_id ON CONFLICT DO NOTHING",
        id,
      );
      //new id for new cart, store it in here
      cartID = newCart.cart_id;
    } else {
      //we use the existing cart id
      cartID = cartExists.cart_id;
    }

    //insertion , enforced no duplication product items
    const cartItems = await db.one(
      `INSERT INTO 
       cart_items AS ci (description,quantity, cart_id, product_id,price) 
       VALUES ($1, $2, $3, $4, $5) 
       RETURNING ci.id, ci.description, 
       ci.quantity, ci.cart_id,
       ci.product_id, ci.price, ci.created_at`,
      [
        productInfo.description,
        quantity, //user requested quantity
        cartID, //the cart, either new or existing
        productInfo.product_id, //the official product id
        productInfo.price, //the price from products table
      ],
    );

    //items created, return info confirmation
    return res.status(201).json({
      cartid: cartItems.cart_id, //use assoicated cart
      itemsID: cartItems.id, //user associated cart items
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
  "/cart/items/:ciID",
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
      [uID],
    );

    //if the cart do not exists
    if (!checkCart) {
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
      [ciID, checkCart.cart_id],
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
    return res.status(204).send();
  },
);

//order establishement
router.post(
  "/orders",
  JWTAuth,
  checkShipping,
  inputErrhandle,
  async (req, res) => {
    const userid = req.auth.userID;
    //enforce shipping method values in databse as well what is allowed
    const shipping = req.body.shipping; //require validation

    //check if user has a cart
    const checkCart = await db.oneOrNone(
      "SELECT cart_id FROM cart WHERE user_id = $1",
      [userid],
    );
    if (!checkCart) {
      return res.status(404).json({
        error: "Cart not found",
      });
    }

    //using trsnasaction
    //autoatic commits when suceed, if rehects it.
    // will rollback when an error is thrown
    //need to set isolation level as well, concurrency
    //either succed or failed together
    //using transactions to maintain data consistency
    const orderCreation = await db.tx(async (t) => {
      //SELECT items from cart, cart items and product
      //ready for inserting the cart items into the order items
      //p.isactive get priceing from active products
      //the price is the current order time south of truth
      //as the order is about to be established
      //is distinct from cmparasion function
      //get cart items
      //locks the selected product rows to avoid making changes from the admin midway,
      //awaits unti transaction finishes then change
      //The conflicitng row locks remain held throughout checkout until commit or rollback,
      // locked until commit or rollback
      //so row lock across entire transaction to protect from other concurrent transactions
      //acquiring row level rock when reading records when this starts
      //The lock protects the database state, not the accuracy of values stored in memory
      const orderItems = await t.any(
        `SELECT 
        products.price AS "pPrice", 
        cart_items.price AS "ciPrice",
        cart_items.cart_id AS "cicID",
        cart_items.quantity AS "ciQuant",
        cart_items.description AS "ciDesc",
        cart_items.product_id AS "ciPid",
        cart_items.price IS DISTINCT FROM products.price AS "priceChange",
        cart_items.quantity * cart_items.price AS "lineSubtotal",
        SUM(cart_items.quantity * cart_items.price) OVER() AS "orderTotal"
      FROM cart_items AS ci 
      JOIN products AS p ON p.product_id = ci.product_id
      JOIN cart AS c ON c.cart_id = ci.cart_id
      WHERE c.user_id = $1 AND p.is_active = TRUE
      FOR UPDATE OF products`,
        [userid],
      );

      //user has no cart items
      if (orderItems.length === 0) {
        throw new Error("Cart items not found");
      }

      //validate price after acquiring lock
      const hasPriceChanged = orderItems.some((items) => {
        return items.priceChange;
      });

      //return 409 as the estimated price in the
      //cart conflict with the current checkout price
      //conflict with the current state of a resource
      //The client made a valid request using iformaiton that has become outdated
      //this checks whether the price has change when creating the order , like the product price changes previously
      if (hasPriceChanged) {
        //throw an conflic error with details
        throw new Error("Price Changed", {
          cause: {
            message: "Changes in price",
            items: orderItems.map((items) => ({
              product_id: items.ciPid,
              quantity: items.ciQuant,
              cartPrice: items.ciPrice,
              linesubtotal: items.lineSubtotal,
              priceChanged: items.priceChange,
            })),
            proposedSubtotal: orderItems[0].orderTotal,
          },
        });
      }

      //takke a shipping method from use
      let shipping_cost;

      if (shipping === "standard") {
        shipping_cost = 5; //standard price
      }
      shipping_cost = 10; //express

      //subtotal of all items and shipping cost
      //final cost
      //the input depend on the retrieved and validated database state
      //the order total is prommoted to NUMERIC type in postgres
      //the total is serialized as a string to avoid losing precision
      //A value's type inside the database does not necessarily correspond to its type inside the js runtime
      const orderTotal = new Decimal(orderItems[0].orderTotal);
      //maintain precision
      const finalPrice = orderTotal.plus(shipping_cost);

      //transaction context object
      //created order for user
      //this will raise Queryresult error if fail and rollback
      const status = "pending";
      //need to quote order as it s a reserved word else throw syntax error
      //order creation
      const orderResult = await t.one(
        `INSERT INTO 
         "order" (user_id, total,shipping,status)
         VALUES($1, $2, $3, $4)
         RETURNING order_id,user_id, total,shipping, status, created_at`,
        [userid, finalPrice, shipping, status],
      );

      //rows to be inserted into order items
      //map each object fromm the cart to and created an order item object and then inset into the order items table
      //an array of established orders
      const finalOrder = orderItems.map((items) => ({
        description: items.ciDesc,
        order_id: orderResult.order_id, //order id to be insertef into order items
        price: items.pPrice, //i am inserting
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
      //JOIN based on the corresponding foreign key
      //identify the recently created oreder with the recently created order id from the order table,
      // a more focused identifier rather tha a user scope update
      //if identifying the order using the user id, it is possible to identigy multiple ordeers when the intention
      //is to focus on one
      //the order id is a primmary key that uniquely identify the order within a table
      const updatedProducts = await t.any(
        `UPDATE products as p 
       SET p.stock_quantity = p.stock_quantity - oi.quantity
       FROM order_items AS oi 
       JOIN order as o ON o.order_id = oi.order_id
       WHERE o.order_id = $1
       AND p.product_id = oi.product_id
       AND p.is_active = TRUE
       AND p.stock_quantity >= oi.quantity
       RETURNING p.product_id AS pid ,
       p.stock_quantity AS stock`,
        [orderResult.order_id],
      );

      //should throw an error in here and rollback instead of returning a http response which lead to inconsistent business state
      //if the user order is not found, throw an error not return http status codes
      //the transaction manager does not understand the semmantics of HTTP status codes
      //when returning any value the promise outcoe is resolved, res.status is an ordinary method caslled on the response object
      //it does not throw, so from the transaction manager view this is a callback that returned successfully which means COMMIT
      //Inside the transacton, signal failure by throwing
      //translate errors between layers
      //return singals normal completion
      //Another exception is returning an error object fufills the callback promise with that object as its value
      if (updatedProducts.length === 0) {
        throw new Error("Order not found or No rows were updated");
      }

      //if not all products are completely updated
      //Check the length of the updated items against the items that the user ordered
      //considering we just inserted the items intot the order items table
      //just checking the length not using the returning values
      //the products updated are the same as the product ordered
      //rollback when this error is thrown
      if (updatedProducts.length !== odrItems.length) {
        throw new Error("Some products are not updated");
      }

      //clear user cart items
      //one user has only one cart id
      const clearCart = await t.result(
        "DELETE FROM cart_items WHERE cart_id = $1",
        [orderItems[0].ciCID],
      );

      //no deletion performed
      //rollback
      //changes are reversed
      //also if checkout is abandoned in this process then rollback
      //the insertions into the tables are also reversed
      if (clearCart.rowCount === 0) {
        throw new Error("Cart not found", {
          rowsDeleted: clearCart.rowCount, //this will be 0
        });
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
    //Order created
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

  //get all use order items and details
  //return an array of roles
  //list out all the order user got
  //ensure the row are specified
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
    JOIN order_items AS oi ON o.order_id = oi.order_id
    WHERE o.user_id = $1
    ORDER BY o.order_id, oi.id 
    `,
    [userid],
  );

  //now rows returned, order items not found
  if (orders.length === 0) {
    return res.status(404).json({
      error: "Order items not found",
    });
  }

  //one user can have many orders, one userid --> many  order id
  //one user has many orders
  const results = groupOrders(orders);

  res.status(200).json({
    results,
  });
});

//get a specific item
//GET ONE SPECIFIC ORDER OF A USER
router.get("/orders/:id", JWTAuth, async (req, res) => {
  const singleOrderid = req.params.id;
  const userid = req.auth.userID;

  //check if user has order
  const checkOrder = db.oneOrNone(
    "SELECT order_id FROM order WHERE user_id = $1 AND order_id = $2",
    [userid, singleOrderid],
  );

  //if no order
  if (!checkOrder) {
    return res.status(404).json({
      error: "Error not found",
    });
  }

  //show the order items only from that requested order
  const orderItems = db.any(
    `SELECT id, description, price, quantity, product_id
     FROM order_items
     JOIN order_items.order_id = order.order_id
     WHERE order.order_id = $1`,
    [checkOrder.order_id],
  );

  if (orderItems.length === 0) {
    res.status(404).send({
      error: "Order items not found",
    });
  }

  return res.status(200).json({
    orderID: checkOrder.order_id,
    odrItemid: orderItems.id,
    productID: orderItems.product_id,
    name: orderItems.description,
    price: orderItems.price,
    quantity: orderItems.quantity,
  });
});

//intiate payment, index into payment table
//create a strip checkout session
router.post("/orders/checkout-session", JWTAuth, async (req, res) => {
  //use userid to identigy order
  const userid = req.auth.userID;

  //retrieve user associated order and order items
  const userOrders = await db.any(
    `SELECT oi.description AS "oiDesc",
     oi.price AS "oiPrice", 
     oi.quantity AS "oiQuant",
     oi.product_id AS "oiPid",
     oi.created_at AS "oiCreatedat", 
     o.order_id AS "oOrderid",
     o.total AS "oTotal"
    FROM order_items AS oi 
    JOIN order AS o  ON o.order_id = oi.id
    WHERE o.user_id = $1`,
    [userid],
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
  const status = "initiated";
  const payment = await db.one(
    "INSERT INTO PAYMENTS (order_id, user_id, status,total) VALUES($1,$2,$3,$4) RETURNING id, order_id",
    [userOrders.oOrderid, userid, status, userOrders.oTotal],
  );

  // map it to stripe api defined schema
  //maybe add adjustable quantity during checkout ltr
  //the line items represents the individual products or services being purchased with that session
  const lineItems = userOrders.map((items) => ({
    price_data: {
      currency: "USD",
      unit_amount: items.oiPrice, //this must be a non negative integer
      product: items.oiPid, //items product id from db
      product_data: {
        name: items.oiDesc, //the product name
      },
      //property of each individual item
      quantity: items.oiQuant,
    },
  }));

  //Create stripe checkout session
  //session instance
  //the paramter requred to create the checout session and request options
  const session = await stripe.checkout.sessions.create(
    {
      //items that the user bought, need to index db
      mode: "payment", //one time payments
      client_reference_id: payment.order_id, //order id to reference the checkout session
      line_items: lineItems,
      //session metadata
      metadata: {
        payment_id: payment.id, //payment id to identify; payment
        order_id: payment.order_id, // order id to  identigy order
      },

      //if payment success, this page will be returned to user
      success_url: `https://${process.env.HOST}/success.html`,
      //cancel order
      cancel_url: `https://${process.env.HOST}/cancel.html`,
    },
    {
      //if the first request failed, the API re executes with the same key and returns a new response
      //Stripe can prevent duplicate checout sessions from being created, but only if it is using the same idempotency ey
      //same key -> idempotent
      //same key + same requests parameters = same operation
      idempotencyKey: uuidv4(), //this will be sent as an HTTP header
    },
  );

  //UPDATE payment status to pending when a checkout session is created
  //also store the sessio id string in the payments table to associate with stripe, unique identifier
  //the session is stored after the checkout session is created
  await db.none(
    `UPDATE payments 
     SET status = $1, 
     stripe_session_id = $2 
     WHERE user_id = $3 
     AND order_id = $4`,
    ["pending", session.id, userid, session.metadata.order_id],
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
          //rejects with Queryresults error and rollback
          const paymentStatus = "paid";
          await t.none(
            "UPDATE PAYMENTS SET status = $1 WHERE stripe_session_id = $2 AND id = $3",
            [paymentStatus, session.id, session.metadata.payment_id],
          );

          //update order status, identify order by userid
          //will reject with query results error and rollback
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
//only one default export per module
//when importing in the app file, the name written for a default import is a local binding name chosen,
//not an export name that mst be matched
export default router;
