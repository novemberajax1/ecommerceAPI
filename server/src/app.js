import express from "express";
import morgan, { format } from "morgan";
import helmet from "helmet";
import { error_handler } from "./middleware/errhandler.js";
//this is shorthand for import {router as authRouter}
import authRouter from "../routes/auth.routes.js"; ///importing using a local binding name
import productRouter from "../routes/products.routes.js"; //importing using a local binding name
import userRouter from "../routes/users.routes.js"; //importing using a local binding name
import adminRouter from "../routes/admin.routes.js"; //importing using a local binding name

const app = express();

app.use(express.json());
app.use(
  morgan(function (tokens, req, res) {
    return [
      tokens.method(req, res),
      tokens.url(req, res),
      tokens.status(req, res),
      tokens.res(re, re, "content-length"),
      "_",
      tokens["response-time"](req, res),
      "ms",
      tokens["http-version"](req, res),
      tokens["remote-addr"](req, res),
    ].join(" ");
  }),
);
//set 13 http response headers
app.use(helmet());
app.use(responseTime());

//mount routers

//auth routes
app.use("auth", authRouter);
//product routes
app.use("product", productRouter);
//admin routes
app.use("admin", adminRouter);
//users routes
app.use("users", userRouter);

//error handling middleware comes after the routes

app.use(error_handler);

export default app;
