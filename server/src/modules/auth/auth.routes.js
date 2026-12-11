import { Router } from "express";
import { crendentialValidate, credientialLogin, inputErrhandle } from "./auth.validation.js";
import { signup, login } from "./auth.controller.js";

const router = Router();

router.post(
  "/signup",
  crendentialValidate,
  inputErrhandle,
  signup,
);

router.post(
  "/login",
  credientialLogin,
  inputErrhandle,
  login,
);

export default router;
