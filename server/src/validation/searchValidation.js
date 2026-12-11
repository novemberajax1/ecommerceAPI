import { query, param, validationResult } from "express-validator";

// Validate product search
const productSearch = [
  query("q")
    .isString()
    .withMessage("Search term must be a string")
    .bail()
    .trim()
    .notEmpty()
    .withMessage("Search term is required"),

  // Validate page number
  query("page")
    .optional()
    .isString()
    .withMessage("Invalid page type")
    .bail()
    .trim()
    .isInt({ min: 1 })
    .withMessage("Invalid page")
    .bail()
    .toInt(),

  // Validate number of products per page
  query("limit")
    .optional()
    .isString()
    .withMessage("Invalid limit type")
    .bail()
    .trim()
    .isInt({ min: 10, max: 100 })
    .withMessage("Items per page must be between 10 and 100")
    .bail()
    .toInt(),
];

// Validate a specific product ID
const productSpecific = [
  param("id")
    .trim()
    .notEmpty()
    .withMessage("Product ID is required")
    .bail()
    .isInt({ min: 1 })
    .withMessage("Invalid product ID"),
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

export { productSearch, productSpecific, inputErrhandle };
