import db from "../../database/postgres.js";

export async function getCart(req, res) {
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
}

export async function addCartItem(req, res) {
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
}

export async function removeCartItem(req, res) {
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
}
