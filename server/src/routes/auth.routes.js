import { Router } from "express";
import {
  crendentialValidate,
  credientialLogin,
  inputErrhandle,
} from "../validation/authValidation.js";
import argon2 from "argon2";
import { randomBytes } from "node:crypto";
import db from "../database/postgres.js";
import jwt from "jsonwebtoken";

const router = Router();

const DUMMY_HASH = await argon2.hash(randomBytes(32).toString("hex"));

//use seed scrupt to inject admin data to table before everythig

//authN
router.post(
  "/signup",
  crendentialValidate,
  inputErrhandle,
  async (req, res) => {
    //extraction
    const { email, password } = req.body;

    //hash password
    const passwordHash = await argon2.hash(password);

    //user obj
    //we need to ensure the first one in the db is a admin,
    const userDetails = {
      uEmail: email,
      uPhash: passwordHash,
    };

    //create user
    //enforced email constraint
    //ON CONFLICT DO NOTIHING skips inserting a row when there is a conflcit, return 0 rows
    //explicitly alter the behavior of the db
    const result = await db.oneOrNone(
      `INSERT INTO users(email,password_hash)
       VALUES($1,$2,$3)
       ON CONFLICT (email) DO NOTHING 
       RETURNING id`,
      [userDetails.uEmail, userDetails.uPhash],
    );

    //if nothing to return because of conflict no insertion
    if (!result) {
      return res.status(409).send({
        error: "Duplicate credential",
      });
    }

    //secret to sign

    const secret = process.env.JWT_SECRET;
    //automatic login , including the id in user id in the payload of the JWT token
    //generate and sign JWT
    //payload,secret, expiration time
    const token = jwt.sign({ userID: result.id }, secret, {
      expiresIn: "15m",
    }); //expires in 15 minutes

    //send the JWT back to client
    return res.status(201).json({
      token: token,
      message: "User created",
    });
    //send JWT to client
  },
);

//subsequent logins

router.post("/login", credientialLogin, inputErrhandle, async (req, res) => {
  const { email, password } = req.body;

  //compare the stored hash to the inputted pasword
  const results = await db.oneOrNone(
    `SELECT id, password_hash
    FROM users 
    WHERE email = $1`,
    email,
  );

  //if user not found
  if (!results) {
    return res.status(404).send({
      error: "User not found",
    });
  }

  //dummy hash to prevent timing attacks
  //if user or not exists, there is still a hash
  const hash = results.password_hash ?? DUMMY_HASH;

  //password vertificaiton
  const verified = await argon2.verify(hash, password);

  //also verify the password hash even the user is not found
  if (!verified) {
    return res.status(401).send({
      error: "Invalid username or password", //vague error response on purpose
    });
  }

  //secret
  const secret = process.env.JWT_SECRET;

  //generate a token for the usr and sign
  //the signature is generatred fro, payload, header and secret provided
  const token = jwt.sign({ userID: results.id }, secret, {
    expiresIn: "15m",
  });

  //send the token back
  return res.status(200).json({
    message: "Login successfully",
    token: token,
  });

  //on other endpoints then when the user request protected path, they send the token back,
  //then the JWT middleare extracts, verifies it,the token,
  //then authorization checks who is allow to access what
});

export default router;
