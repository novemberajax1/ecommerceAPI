import db from "../src/database/postgres.js";
import argon2 from "argon2";
import "dotenv/config";

//get the admin details from the env file
const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;

try {
  //normalize
  const email = ADMIN_EMAIL.trim().toLowerCase();
  //create password_hash
  const hash = await argon2.hash(ADMIN_PASSWORD);

  const role = "admin";

  //DO NOTHING stops the insertion, skip it
  //so users stay users,
  //cannot create another admin
  //for now no duplicate admin
  //no other admin created
  // the id is returned foe confirmed creatin of admin
  const adminCreate = await db.oneOrNone(
    `
    INSERT INTO users (email,password_hash,role)
    VALUES($1,$2,$3)
    ON CONFLICT (email) DO NOTHING
    RETURNING id`,
    [email, hash, role],
  );
  //if created then left else right
  //shorthand
  console.log(
    adminCreate
      ? `Admin created with id ${adminCreate.id}`
      : "A user with that email already exists; nothign was changed",
  );
} catch (err) {
  console.log(err);
} finally {
  //shuts dwon this particular db instance
  await db.$pool.end();
}

//the env file is located at the root of the project directory (ecommece api)
//when executing this file, .env was looked up  and it was not found
