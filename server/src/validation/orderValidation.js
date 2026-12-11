import { param, validationResult } from "express-validator";

//validator params

export const getOrderValidation = param("id")
  .trim()
  .notEmpty()
  .withMessage("Order id is required")
  .isInt({ min: 1 })
  .withMessage("Invalid Order ID");
