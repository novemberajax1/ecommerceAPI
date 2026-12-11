import { body, param, validationResult } from "express-validator";

// Validate adding cart items
const addCartItems = [
  body("quantity")
    .custom((value) => {
      return typeof value === "number" || typeof value === "string";
    })
    .withMessage("Invalid quantity type")
    .bail()
    .trim()
    .notEmpty()
    .withMessage("Quantity is required")
    .bail()
    .isInt({ min: 1 })
    .withMessage("Invalid quantity")
    .bail()
    .toInt(),

  // Preserve BIGINT identifiers as strings
  body("pID")
    .isString()
    .withMessage("Product ID must be a string")
    .bail()
    .trim()
    .notEmpty()
    .withMessage("Product ID is required")
    .bail()
    .isInt({ min: 1 })
    .withMessage("Invalid product ID"),
];

// Validate removal of cart items
const removeItems = [
  param("ciID")
    .trim()
    .notEmpty()
    .withMessage("Cart item ID is required")
    .bail()
    .isInt({ min: 1 })
    .withMessage("Invalid cart item ID"),
];

// Validate shipping method
const checkShipping = [
  body("shipping")
    .isString()
    .withMessage("Shipping must be a string")
    .bail()
    .trim()
    .notEmpty()
    .withMessage("Shipping is required")
    .bail()
    .toLowerCase()
    .isIn(["standard", "express"])
    .withMessage("Invalid shipping method"),
];

// Handle validation errors
function inputErrhandle(req, res, next) {
  const error = validationResult(req);

  if (!error.isEmpty()) {
    return res.status(400).json({
      error: error.array(),
    });
  }

  return next();
}

export { addCartItems, removeItems, checkShipping, inputErrhandle };
