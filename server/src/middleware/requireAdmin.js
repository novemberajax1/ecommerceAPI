import db from "../database/postgres.js"; //
//the .js extension is requires for ES module resolution

//Auth middleware
//name export for easy identification
//no need to search through everything
export async function requireAdmin(req, res, next) {
  //the admin defintly will have an id of 1, it will be the seed data inserted before users
  //db access current
  const id = req.auth.userID; //this is inthe JWT payload

  //source of truth, retirn one result
  // it reflect the current role directly instead of when the JWT has issued
  //if stored inside the JWT payload

  const results = await db.oneOrNone(
    "SELECT role FROM users WHERE id = $1",
    id, //check id
  );
  //User not found
  if (results === null) {
    return res.status(404).send({
      error: "Not found",
    });
  }
  //check first role
  //returns one role
  if (results.role !== "admin") {
    return res.status(403).send({
      error: "Forbidden",
    });
  }
  next(); //pass control to req handler
}
