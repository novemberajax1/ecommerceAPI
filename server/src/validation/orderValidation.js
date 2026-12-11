import { param } from "express-validator";

export const getOrderValidation = param("id")
  .trim()
  .notEmpty()
  .withMessage("Order ID is required")
  .bail()
  .isInt({ min: 1 })
  .withMessage("Invalid order ID");
