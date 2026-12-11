import { Router } from "express";
import JWTAuth from "../middleware/jwtmiddleware.js";
//importing default and named exports from js file
import db, { insertOrderitems } from "../database/postgres.js";
import { v4 as uuidv4, validate as uuidValidate } from "uuid";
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
    //Do not filter by stock when querying product info compare when the result has landed
    const productInfo = await db.oneOrNone(
      `SELECT product_id, 
                  price, 
                  description,
                  stock_quantity 
      FROM products 
      WHERE product_id = $1 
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

    //!create the cart first for users
    //!my business rule is one user one cart
    //!if there is conflict, insertion is skiopped
    let cart = await db.oneOrNone(
      `INSERT INTO cart (user_id)
      VALUES($1)
      ON CONFLICT (user_id) DO NOTHING
      RETURNING cart_id`,
      [id],
    );

    //if the insertion is skipped due to a cart is created then we extract the existing cart_id
    if (!cart) {
      ((cart = await db.one(`
        SELECT cart_id 
        FROM cart 
        WHERE user_id = $1`)),
        [id]);
    }

    const cartID = cart.cart_id;

    //insertion , enforced no duplication product items for carts
    //!skip insertion if duplication
    const cartItems = await db.oneOrNone(
      `INSERT INTO 
       cart_items AS ci (description,quantity, cart_id, product_id,price) 
       VALUES ($1, $2, $3, $4, $5) 
       ON CONFLICT (cart_id, product_id) DO NOTHING 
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

    //if nothing is returned, which means insertion skipped then the product already exists in there
    if (!cartItems) {
      return res.status(409).json({
        error: "Product already exists in cart",
      });
    }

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
    const { shipping } = req.body;

    //using trsnasaction
    //autoatic commits when suceed, if rehects it.
    // will rollback when an error is thrown
    //need to set isolation level as well, concurrency
    //either succed or failed together
    //using transactions to maintain data consistency

    const orderCreation = await db.tx(async (t) => {
      //lock rows
      const cart = await t.oneOrNone(
        `SELECT cart_id
        FROM cart
        WHERE user_id = $1
        FOR UPDATE`,
        [userid],
      );

      if (!cart) {
        throw new Error("Cart Not found");
      }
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
      //Lock both product and cart item rows
      //collect product active status
      //Postgres calculate each individual line subtotal and JS aggregates the returned values
      //conflicting row level modifications must wait until the transaction holding the locks finishes
      const orderItems = await t.any(
        `SELECT 
          p.price AS "pPrice",
          p.is_active AS "isActive"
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
      FOR UPDATE OF p,ci`,
        [cart.cart_id],
      );

      //user has no cart items
      if (orderItems.length === 0) {
        throw new Error("Cart items not found");
      }

      //check product availability before checkout
      //During checkout, you want to validate that all requested products are available rather than
      //sliently exclude unavailable products
      const hasInactiveProduct = orderItems.some((item) => !item.isActive);

      //rollaback
      if (hasInactiveProduct) {
        throw new Error("Product unavailable");
      }

      //Calculate subtotal of all products in the applicaton using current product prices
      //reduce is used to transform an array of multiple elements into a single accumulated value
      //the callbback function here is total determines how to combine the accumulatd value with the current element
      //the new Decimal is the initial value where the accumualtion starts which is 0 right now
      //the returning result value will be the accumulator of the next value in the array
      const orderTotal = orderItems.reduce(
        (total, item) => total.plus(item.currentLineSubtotal),
        new Decimal[0](),
      );

      //validate price after acquiring lock
      const hasPriceChanged = orderItems.some((items) => {
        return items.priceChanged;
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
              currentPrice: items.pPrice,
              linesubtotal: items.lineSubtotal,
              currentLineSubtotal: items.currentLineSubtotal,
              priceChanged: items.priceChange,
            })),
            proposedSubtotal: orderTotal.toString(), //maintain decimal precision, postgres interpret as unknown at first but inseting into nuneric it will convert
          },
        });
      }

      //takke a shipping method from use
      let shipping_cost;

      if (shipping === "standard") {
        shipping_cost = 5; //standard price
      } else if (shipping === "express") {
        shipping_cost = 10;
      } else {
        //2nd level enforcement, maybe dont need this
        throw new Error("Invalid shipping Method");
      }

      const finalPrice = orderTotal.plus(shipping_cost);

      //transaction context object
      //created order for user
      //this will raise Queryresult error if fail and rollback
      const status = "pending";
      //need to quote order as it s a reserved word else throw syntax error
      //order creation
      const orderResult = await t.one(
        `INSERT INTO "order" (
            user_id,
            total,
            shipping,
            status
         )
         VALUES($1, $2, $3, $4)
         RETURNING 
          order_id,
          user_id,
          total,
          shipping,
          status,
          created_at`,
        [userid, finalPrice.toString(), shipping, status], //maintain decimal percision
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
      const insertedItems = await t.any(insertOrderitems(finalOrder));

      //ensure all items are inserted intot he order items
      if (insertedItems.length !== finalOrder.length) {
        throw new Error("Some order items were not inserted");
      }

      //bulk update based on order id not user id as it directly identigies the order
      // instead of multiple orders from the user
      const updatedProducts = await t.any(
        `UPDATE products as p 
       SET stock_quantity = 
            p.stock_quantity - oi.quantity
       FROM order_items AS oi 
       WHERE oi.order_id = $1
            AND p.product_id = oi.product_id
            AND p.is_active = TRUE
            AND p.stock_quantity >= oi.quantity
       RETURNING p.product_id AS pid ,
       p.stock_quantity AS stock`,
        [orderResult.order_id],
      );

      //order not found
      if (updatedProducts.length === 0) {
        throw new Error("Order not found");
      }

      //product cold not be updated
      if (updatedProducts.length !== insertedItems.length) {
        throw new Error("Unavailable product or Insufficient stock");
      }

      //clear user cart items
      //one user has only one cart id
      const clearCart = await t.result(
        "DELETE FROM cart_items WHERE cart_id = $1",
        [cart.cart_id],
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

      //rows to be cleared is not equal to the items selected to be inserted
      if (clearCart.rowCount !== orderItems.length) {
        throw new Error("Cart items could not be cleared");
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
          items: insertedItems.map((items) => ({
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

  //one user can have many orders, one userid --> many  order id
  //one user has many orders

  return res.status(200).json({
    results: groupOrders(orders),
  });
});

//get a specific item
//GET ONE SPECIFIC ORDER OF A USER
router.get("/orders/:id", JWTAuth, getOrderValidation, async (req, res) => {
  const orderID = req.params.id;
  const userid = req.auth.userID;

  //get a specific order
  //with liensubtotal of each item and all total
  //one order have multiple items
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

  //structure
  const order = groupOrders(specificOrder);

  return res.status(200).json(order);
});

//intiate payment, index into payment table
//create a strip checkout session
//idempotency is implemented in here to prevent the client for sending the same
//  payment attempts and stripe to create two same checkout session
//The client generated idempotency key is associated witht the payment attempt, which is stored in the payments table
//When the client intiate the payment attempt, it sends its key, then it is persisted in the database
//Then, the stripe key is derived for the client associated payment attempt  ``checkout-payment-${payment.id}``, session created
//Then if my backend never received a response from stripe, we do not know whether the operation has succeeded
//So the client retries the payment attempt, the backend finds the existing payment attempt instead of inserting another payment record
//Then retries Stripe using the original stripe idempotency key

router.post("/orders/checkout-session", JWTAuth, async (req, res) => {
  //use userid to identigy order
  const userid = req.auth.userID;
  //retriebve the order ID from client
  const { orderID } = req.body ?? {};
  //retrieve the client idempotency key from the client
  //include this in the req body when sending a checkout session request
  //The client idempotency key is for preventing client duplicate attempts
  //if the requests time out, the client must send the same key rather than generate another one
  const idempotenceyKey = req.get("Idempotency-Key");

  // check empty
  if (!idempotenceyKey) {
    return res.status(400).send({
      error: "Key required",
    });
  }

  //checK valid uuid
  if (!uuidValidate(idempotenceyKey)) {
    return res.status(400).send({
      error: "Invalid Key",
    });
  }

  //retrieve user associated order and order items
  //Verify the user owns the order
  const userOrders = await db.any(
    `SELECT 
      oi.description AS "oiDesc",
      oi.price AS "oiPrice", 
      oi.quantity AS "oiQuant",
      oi.product_id AS "oiPid",
      oi.created_at AS "oiCreatedat", 
      o.order_id AS "oOrderid",
      o.total AS "oTotal"
    FROM order_items AS oi 
    JOIN "order" AS o  ON o.order_id = oi.order_id 
    WHERE o.user_id = $1
      AND o.order_id = $2
    ORDER BY oi.id`,
    [userid, orderID],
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
  //also insert the client generated idempotency key
  //persist the client key into the record
  const status = "initiated";
  //The payment record must be recorded in the db before initiating the external stripe operation
  //skips insertion if conflict duplicate
  let payment = await db.oneOrNone(
    `INSERT INTO PAYMENTS 
        (order_id, user_id, status,total,client_idempotency_key) 
    VALUES($1, $2, $3, $4, $5) 
    ON CONFLICT (user_id, client_idempotency_key) DO NOTHING 
    RETURNING id, order_id`,
    [
      userOrders[0].oOrderid,
      userid,
      status,
      userOrders[0].oTotal,
      idempotenceyKey,
    ],
  );

  //Retreive the existing record if there is a retry
  if (!payment) {
    //we use the existing record
    payment = await db.one(
      `SELECT id, order_id, status
       FROM payments
       WHERE user_id = $1
          AND client_idempotency_key = $2`,
      [userid, idempotenceyKey],
    );
  }

  //prevent reuse of an idempotency key for another order
  //is this the correct payment operation
  if (String(payment.order_id) !== String(orderID)) {
    return res.status(409).json({
      error: "Idempotency Key belongs to another order",
    });
  }

  //avoid restart a payment attempt that is completeed
  //Only payment attempts in certain states are eligible to proceed throught checkout
  if (!["initiated", "pending"].includes(payment.status)) {
    return res.status(409).json({
      error: "Payment is no longer eligible for checkout",
    });
  }

  //stripe idempotency key
  const stripeKey = `checkout-payment-${payment.id}`;

  // map it to stripe api defined schema
  //maybe add adjustable quantity during checkout ltr
  //the line items represents the individual products or services being purchased with that session
  const lineItems = userOrders.map((items) => ({
    price_data: {
      currency: "usd",
      unit_amount: Number(items.oiPrice), //this must be a non negative integer
      product: items.oiPid, //items product id from db
      product_data: {
        name: items.oiDesc, //the product name
      },
      //property of each individual item
      quantity: Number(items.oiQuant),
    },
  }));

  //if retry where there is an existing session
  //determine whether a Stripe checkout session has already been created for that particulat payment attempt
  //if exists then redirect back to the checkoutURL

  let session;
  //if there is an existing sesison when retrying the req use the exsitng one and update instead of creating one
  if (payment.stripe_session_id) {
    session = await stripe.checkout.sessions.retrieve(
      payment.stripe_session_id,
    );
  } else {
    //if no existing checkout seesion create one
    session = await stripe.checkout.sessions.create(
      {
        //items that the user bought, need to index db
        mode: "payment", //one time payments

        client_reference_id: String(payment.order_id), //order id to reference the checkout session

        line_items: lineItems,

        //session metadata
        metadata: {
          payment_id: String(payment.id), //payment id to identify; payment
          order_id: String(payment.order_id), // order id to  identigy order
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
        //derive the key from the payment id to identify the payment
        //so every retry payment atttempt will use the same stripe key and req parameters
        idempotencyKey: stripeKey,
      },
    );
  }

  //UPDATE payment status to pending when a checkout session is created
  //also store the sessio id string in the payments table to associate with stripe, unique identifier
  //the session is stored after the checkout session is created
  //identify by the payment id more precise
  await db.none(
    `UPDATE payments 
     SET 
      status = $1, 
      stripe_session_id = $2 
     WHERE 
      id = $3
      AND status IN ('initiated', 'pending')`,
    ["pending", session.id, payment.id],
  );

  //avoid redirect to an expired of completed session
  //it ensures that the session is still usable before redirecting customer
  //so we can either retrieve or create a new session
  //checking whether the session is no longer accepts checking actiivty or a valid url
  if (session.status !== "open" || !session.url) {
    //req is valid, user is authenticated, idempotency key is valid, the session exists
    //but the current state of the resource conflict with the requested operation
    return res.status(409).json({
      error: "Checkout session is no longer active",
    });
  }

  //redirect the customer to stripe checkout page
  //customer deals with stripe
  res.redirect(303, session.url);
});

//only one default export per module
//when importing in the app file, the name written for a default import is a local binding name chosen,
//not an export name that mst be matched
export default router;
