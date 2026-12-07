import { query, param, validationResult } from "express-validator";
//saarch a wide range of product matches specific q pattern
const productSearch = [
  query("q") //this is a required query paramter
    .trim()
    .notEmpty()
    .withMessage("Search term is required")
    .isString()
    .withMessage("Invalid search term"),

  //declare optional, receive as strings and transforms to int
  //safely transforms
  //isInt work for both string and number typee
  //accepts valid integer strings but not "abc" strings
  //more flexibility
  query("page")
    .optional()
    .trim()
    .isInt({ min: 1 }) //start fromm page 1, no negative values
    .withMessage("Invalid page")
    .toInt(), //32 bit integer
  //declare optional, string to int
  query("limit")
    .optional()
    .trim()
    //this method works for both string and number
    .isInt({ min: 10, max: 100 })
    .withMessage("Invalid limit,items per page should be within 10 and 100")
    .toInt(),
];

//searches for specific product using id
const productSpecific = [
  param("id")
    .trim()
    .notEmpty()
    .withMessage("ProductID is required")
    .isInt()
    .withMessage("Invalid product id"),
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

export { productSearch, productSpecific, inputErrhandle };
