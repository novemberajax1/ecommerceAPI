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


const secret = process.env.JWT_SECRET;



// Generate the dummy hash once at startup
const DUMMY_HASH = await argon2.hash(
  randomBytes(32).toString("hex"),
);

// Register a new user
router.post(
  "/signup",
  crendentialValidate,
  inputErrhandle,
  async (req, res) => {
    const { email, password } = req.body;

    // Hash the password
    const passwordHash = await argon2.hash(password);

    const userDetails = {
      uEmail: email,
      uPhash: passwordHash,
    };

    // Insert the user and handle duplicate emails
    const result = await db.oneOrNone(
      `INSERT INTO users(email, password_hash)
       VALUES($1, $2)
       ON CONFLICT (email) DO NOTHING
       RETURNING id`,
      [userDetails.uEmail, userDetails.uPhash],
    );

    if (!result) {
      return res.status(409).json({
        error: "Duplicate credential",
      });
    }

    // Generate an access token
    const token = jwt.sign(
      { userID: result.id },
      secret,
      {
        algorithm: "HS256",
        expiresIn: "15m",
      },
    );

    return res.status(201).json({
      token,
      message: "User created",
    });
  },
);

// Authenticate an existing user
router.post(
  "/login",
  credientialLogin,
  inputErrhandle,
  async (req, res) => {
    const { email, password } = req.body;

    // Retrieve the stored credentials
    const results = await db.oneOrNone(
      `SELECT id, password_hash
       FROM users
       WHERE email = $1`,
      [email],
    );

    // Use the real hash if the user exists
    // Otherwise use the dummy hash
    const hash = results?.password_hash ?? DUMMY_HASH;

    // Always perform password verification
    const verified = await argon2.verify(hash, password);

    // Reject nonexistent users and incorrect passwords
    // using the same HTTP response
    if (!results || !verified) {
      return res.status(401).json({
        error: "Invalid email or password",
      });
    }

    // Generate an access token
    const token = jwt.sign(
      { userID: results.id },
      secret,
      {
        algorithm: "HS256",
        expiresIn: "15m",
      },
    );

    return res.status(200).json({
      message: "Login successful",
      token,
    });
  },
);

export default router;