import { body, param, validationResult } from "express-validator";

// Validate product creation
const adminProductValidate = [
  body("description")
    .isString()
    .withMessage("Invalid description")
    .bail()
    .trim()
    .notEmpty()
    .withMessage("Description is required"),

  body("price")
    .custom((value) => typeof value === "number")
    .withMessage("Price must be a number")
    .bail()
    .isInt({ min: 0 })
    .withMessage("Invalid price"),

  body("stk_quantity")
    .custom((value) => typeof value === "number")
    .withMessage("Quantity must be a number")
    .bail()
    .isInt({ min: 1 })
    .withMessage("Invalid quantity"),
];

// Supported fields for partial product updates
const allowedFields = ["price", "quantity", "is_active"];

// Require at least one supported field
const requiredUpdateField = body()
  .isObject()
  .withMessage("Request body must be an object")
  .bail()
  .custom((value) => {
    return allowedFields.some((field) => {
      return Object.hasOwn(value, field);
    });
  })
  .withMessage("At least one product field must be provided");

// Validate partial product updates
const adminUpdateProductValidate = [
  param("id").trim().isInt({ min: 1 }).withMessage("Invalid product ID"),

  requiredUpdateField,

  body("price")
    .optional()
    .custom((value) => typeof value === "number")
    .withMessage("Price must be a number")
    .bail()
    .isInt({ min: 0 })
    .withMessage("Invalid price"),

  body("quantity")
    .optional()
    .custom((value) => typeof value === "number")
    .withMessage("Quantity must be a number")
    .bail()
    .isInt({ min: 0 })
    .withMessage("Invalid quantity"),

  body("is_active")
    .optional()
    .custom((value) => typeof value === "boolean")
    .withMessage("is_active must be a boolean"),
];

// Validate product deletion
const adminDeleteProductValidate = [
  param("id").trim().isInt({ min: 1 }).withMessage("Invalid product ID"),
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

export {
  adminProductValidate,
  adminUpdateProductValidate,
  adminDeleteProductValidate,
  inputErrhandle,
};
