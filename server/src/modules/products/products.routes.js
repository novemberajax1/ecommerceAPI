import { Router } from "express";
import { productSearch, productSpecific } from "./products.validation.js";
import { inputErrhandle } from "../../middleware/validationErrors.js";
import { searchProducts, getProduct } from "./products.controller.js";

const router = Router();

router.get("/search", productSearch, inputErrhandle, searchProducts);

router.get("/:id", productSpecific, inputErrhandle, getProduct);

export default router;
