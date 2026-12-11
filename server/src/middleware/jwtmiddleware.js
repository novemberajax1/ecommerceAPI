import { expressjwt } from "express-jwt";

const secret = process.env.JWT_SECRET;

// Validate configuration at startup
if (!secret) {
  throw new Error("JWT_SECRET is not configured");
}

// Extract and verify the JWT from the Authorization header
// Make the verified payload available through req.auth
const JWTAuth = expressjwt({
  secret: secret,
  algorithms: ["HS256"],
  credentialsRequired: true,
});

export default JWTAuth;
