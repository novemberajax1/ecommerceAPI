import { body, validationResult } from "express-validator";

const crendentialValidate = [
  body("email")
    .isString()
    .withMessage("Email must be a string")
    .bail()
    .trim()
    .notEmpty()
    .withMessage("Email cannot be empty")
    .bail()
    .isEmail()
    .withMessage("Valid email is required")
    .bail()
    .normalizeEmail(),

  body("password")
    .isString()
    .withMessage("Password must be a string")
    .bail()
    .notEmpty()
    .withMessage("Password cannot be empty")
    .bail()
    .isLength({ min: 15, max: 128 })
    .withMessage("Password must contain between 15 and 128 characters"),
];

const credientialLogin = [
  body("email")
    .isString()
    .withMessage("Email must be a string")
    .bail()
    .trim()
    .notEmpty()
    .withMessage("Email cannot be empty")
    .bail()
    .isEmail()
    .withMessage("Valid email is required")
    .bail()
    .normalizeEmail(),

  body("password")
    .isString()
    .withMessage("Password must be a string")
    .bail()
    .notEmpty()
    .withMessage("Password cannot be empty")
    .bail()
    .isLength({ max: 128 })
    .withMessage("Invalid password length"),
];

// Return validation errors without exposing submitted values
function inputErrhandle(req, res, next) {
  const error = validationResult(req).formatWith(({ msg, path, location }) => {
    return {
      msg,
      path,
      location,
    };
  });

  if (!error.isEmpty()) {
    return res.status(400).json({
      error: error.array(),
    });
  }

  return next();
}

export { crendentialValidate, credientialLogin, inputErrhandle };
