import { Router } from "express";
import JWTAuth from "../auth/jwtmiddleware.js";
import { requireAdmin } from "../auth/requireAdmin.js";
import { adminProductValidate, adminUpdateProductValidate, adminDeleteProductValidate } from "./admin.validation.js";
import { inputErrhandle } from "../../middleware/validationErrors.js";
import { createProduct, updateProduct, deleteProduct } from "./admin.controller.js";

const router = Router();

router.post(
  "/products",
  JWTAuth,
  requireAdmin,
  adminProductValidate,
  inputErrhandle,
  createProduct,
);

router.patch(
  "/products/:id",
  JWTAuth,
  requireAdmin,
  adminUpdateProductValidate,
  inputErrhandle,
  updateProduct,
);

router.delete(
  "/products/:id",
  JWTAuth,
  requireAdmin,
  adminDeleteProductValidate,
  inputErrhandle,
  deleteProduct,
);

export default router;
