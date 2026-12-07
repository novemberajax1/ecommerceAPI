import { body, validationResult } from "express-validator";

const crendentialValidate = [
  body("name")
    .trim()
    .notEmpty()
    .withMessage("Name is required")
    .isString()
    .withMessage("Invalid name"),
  body("email")
    .trim()
    .notEmpty()
    .withMessage("Email cannot be empty")
    .isEmail()
    .withMessage("Valid email is required")
    .normalizeEmail(),
  body("password") //allow whitespace in passwords
    .notEmpty()
    .withMessage("Password cannot be empty")
    .isString()
    .withMessage("Invalid Password"),
];

const credientialLogin = [
  body("email")
    .trim()
    .notEmpty()
    .withMessage("Email cannot be empty")
    .isEmail()
    .withMessage("Valid email is required")
    .normalizeEmail(),
  body("password") //allow whitespace in passwords
    .notEmpty()
    .withMessage("Password cannot be empty")
    .isString()
    .withMessage("Invalid Password"),
];

//when there is a password error, only return the msg
// , the location of the error and the path but no the actual value
//not returning the password value when password do not match
function inputErrhandle(req, res, next) {
  const error = validationResult(req).formatWith(({ msg, path, location }) => {
    return {
      msg,
      path,
      location,
    };
  });

  if (!error.isEmpty()) {
    return res.status(400).send({
      error: error.array(),
    });
  }
  next();
}

export { crendentialValidate, credientialLogin, inputErrhandle };
