import { body, param } from "express-validator";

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

export { addCartItems, removeItems };
