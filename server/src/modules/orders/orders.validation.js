import { body, param } from "express-validator";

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

export const getOrderValidation = param("id")
  .trim()
  .notEmpty()
  .withMessage("Order ID is required")
  .bail()
  .isInt({ min: 1 })
  .withMessage("Invalid order ID");

export { checkShipping };
