import express from "express";
import morgan, { format } from "morgan";
import helmet from "helmet";
import responseTime from "response-time";
import { error_handler } from "./middleware/errhandler.js";
import webhookRouter from "./routes/webhooks.routes.js";
//this is shorthand for import {router as authRouter}
import authRouter from "./routes/auth.routes.js"; ///importing using a local binding name
import productRouter from "./routes/products.routes.js"; //importing using a local binding name
import userRouter from "./routes/users.routes.js"; //importing using a local binding name
import adminRouter from "./routes/admin.routes.js"; //importing using a local binding name

const app = express();

app.use(
  morgan(function (tokens, req, res) {
    return [
      tokens.method(req, res),
      tokens.url(req, res),
      tokens.status(req, res),
      tokens.res(req, res, "content-length"),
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

//stripe webhook router
//mount the webhooke before the JSON parser 
//remain raw bytes
//when the webhook handler sends a response without calling next the requests does not proceed to global JSON parse
//For oridinary API requests, the webhoook routes does ont match, so express continues through the middleware stack until it reaches express.json()
//only the webhook endpoints get parsed as raw byte while the remaining JSON API endpoints usses express.json()
//All these requests bodies initially arrive as bytes, this is where the middleware configuration determines how those bytes are consumed and represented
app.use("/webhooks", webhookRouter);

app.use(express.json());

//mount routers

//auth routes
app.use("auth", authRouter);
//product routes
app.use("products", productRouter);
//admin routes
app.use("admin", adminRouter);
//users routes
app.use("users", userRouter);

//error handling middleware comes after the routes

app.use(error_handler);

export default app;
