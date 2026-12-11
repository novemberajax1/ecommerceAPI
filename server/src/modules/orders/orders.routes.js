import { Router } from "express";
import JWTAuth from "../auth/jwtmiddleware.js";
import { checkShipping, getOrderValidation } from "./orders.validation.js";
import { inputErrhandle } from "../../middleware/validationErrors.js";
import { createOrderHandler, getOrders, getOrder } from "./orders.controller.js";

const router = Router();

router.post(
  "/orders",
  JWTAuth,
  checkShipping,
  inputErrhandle,
  createOrderHandler,
);

router.get("/orders", JWTAuth, getOrders);

router.get(
  "/orders/:id",
  JWTAuth,
  getOrderValidation,
  inputErrhandle,
  getOrder,
);

export default router;
