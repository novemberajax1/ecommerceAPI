import { body, param, validationResult } from "express-validator";

//add cart
const addCartItems = [
  body("quantity")
    .trim()
    .notEmpty()
    .withMessage("Quantity required")
    .isInt({ min: 1 }) //check integer strings as well, with a minimunm of 1
    .withMessage("Invalid integer")
    .toInt(), //32 bit integer in db

  //no convert, using 64 bit integer in db
  body("pID")
    .trim()
    .notEmpty()
    .withMessage("Product id is required")
    .isInt() //check integer strings as well
    .withMessage("Invalid product ID"),
];

//removal of items
//check cart items id
//the cart item is 64 bit BIGINT

const removeItems = [
  param("ciID")
    .trim()
    .notEmpty()
    .withMessage("Cart item id required")
    .isInt()
    .withMessage("Invalid cart item id"),
];

//check shipping from body from user during order creation
//enforce at top level app level
//check empty, check. valid string,normalize string, check valid value
const checkShipping = [
  body("shipping")
    .trim()
    .notEmpty() //check empty
    .withMessage("Shipping is required")
    .isString() //check string
    .withMessage("Invalid shipping")
    .toLowerCase() //normalize
    .isIn(["standard", "express"])
    .withMessage("Invalid shopping method"),
];

function inputErrhandle(req, res, next) {
  const error = validationResult(req);

  if (!error.isEmpty()) {
    return res.status(400).send({
      error: error.array(),
    });
  }
  next();
}

export { addCartItems, removeItems, checkShipping, inputErrhandle };
