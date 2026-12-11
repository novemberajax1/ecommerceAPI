import db from "../../database/postgres.js";

// Administrator authorization middleware
export async function requireAdmin(req, res, next) {
  // Retrieve the authenticated user's ID
  const id = req.auth.userID;

  if (!id) {
    return res.status(401).json({
      error: "Unauthorized",
    });
  }

  // Retrieve the user's current role from the database
  const results = await db.oneOrNone(
    `SELECT role
     FROM users
     WHERE id = $1`,
    [id],
  );

  // Check whether the authenticated account still exists
  if (!results) {
    return res.status(401).json({
      error: "Unauthorized",
    });
  }

  // Verify administrator privileges
  if (results.role !== "admin") {
    return res.status(403).json({
      error: "Forbidden",
    });
  }

  // Authorization successful
  return next();
}
