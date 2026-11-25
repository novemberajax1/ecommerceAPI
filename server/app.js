import express from "express";
import morgan, { format } from "morgan";
import helmet from "helmet";
import responseTime from "response-time";
import error_handler from "./middleware/errhandler.js";
import authRouter from "./routes/auth.routes.js";
import adminRouter from "./routes/admin.routes.js";
import productRouter from "./routes/products.routes.js";
import usersRouter from "./routes/users.routes.js";

const app = express();

app.use(express.json());
app.use(
  morgan(
    ":http-version :method :url :status :res[content-length] - :response-time ms :date ",
  ),
);
//set 13 http response headers
app.use(helmet());
app.use(responseTime());
app.use(error_handler);

export default app;
