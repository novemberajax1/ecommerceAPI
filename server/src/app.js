import express from "express";
import morgan from "morgan";
import helmet from "helmet";
import responseTime from "response-time";

import { error_handler } from "./middleware/errhandler.js";

import webhookRouter from "./modules/payments/webhooks.routes.js";
import authRouter from "./modules/auth/auth.routes.js";
import productRouter from "./modules/products/products.routes.js";
import cartRouter from "./modules/cart/cart.routes.js";
import orderRouter from "./modules/orders/orders.routes.js";
import paymentRouter from "./modules/payments/payments.routes.js";
import adminRouter from "./modules/products/admin.routes.js";

const app = express();

// HTTP request logging
app.use(
  morgan(function (tokens, req, res) {
    return [
      tokens.method(req, res),
      tokens.url(req, res),
      tokens.status(req, res),
      tokens.res(req, res, "content-length"),
      "-",
      tokens["response-time"](req, res),
      "ms",
      tokens["http-version"](req, res),
      tokens["remote-addr"](req, res),
    ].join(" ");
  }),
);

// Set security-related HTTP response headers
app.use(helmet());

// Measure server response time
app.use(responseTime());

// Mount Stripe webhook before the JSON parser
// Preserve the raw request body for signature verification
app.use("/webhooks", webhookRouter);

// Parse JSON request bodies
app.use(express.json());

// Mount application routers
app.use("/auth", authRouter);
app.use("/products", productRouter);
app.use("/admin", adminRouter);
app.use("/users", cartRouter);
app.use("/users", orderRouter);
app.use("/users", paymentRouter);

// Handle unmatched routes
app.use((req, res) => {
  return res.status(404).json({
    error: "Route not found",
  });
});

// Global error-handling middleware
app.use(error_handler);

export default app;
