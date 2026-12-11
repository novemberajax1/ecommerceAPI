import { Router } from "express";
import JWTAuth from "../auth/jwtmiddleware.js";
import { addCartItems, removeItems } from "./cart.validation.js";
import { inputErrhandle } from "../../middleware/validationErrors.js";
import { getCart, addCartItem, removeCartItem } from "./cart.controller.js";

const router = Router();

router.get("/carts", JWTAuth, getCart);

router.post(
  "/carts/items",
  JWTAuth,
  addCartItems,
  inputErrhandle,
  addCartItem,
);

router.delete(
  "/carts/items/:ciID",
  JWTAuth,
  removeItems,
  inputErrhandle,
  removeCartItem,
);

export default router;
