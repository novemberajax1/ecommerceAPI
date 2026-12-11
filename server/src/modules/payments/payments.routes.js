import { Router } from "express";
import JWTAuth from "../auth/jwtmiddleware.js";
import { createCheckoutSession } from "./payments.controller.js";

const router = Router();

router.post("/orders/checkout-session", JWTAuth, createCheckoutSession);

export default router;
