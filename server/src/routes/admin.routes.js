import { Router } from "express";
import { requireAdmin } from "../middleware/requireAdmin.js";
import JWTAuth from "../middleware/jwtmiddleware.js";
import {
  adminProductValidate,
  adminUpdateProductValidate,
  adminDeleteProductValidate,
  inputErrhandle,
} from "../validation/admin_validation.js";
import db from "../database/postgres.js";

const router = Router();

// Create a product
router.post(
  "/products",
  JWTAuth,
  requireAdmin,
  adminProductValidate,
  inputErrhandle,
  async (req, res) => {
    const { description, price, stk_quantity } = req.body;

    const productDetails = {
      pDesc: description,
      pPrice: price,
      pQuantity: stk_quantity,
    };

    const result = await db.one(
      `INSERT INTO products
        (description, price, stock_quantity)
       VALUES ($1, $2, $3)
       RETURNING product_id, description, price,
                 created_at, stock_quantity, is_active`,
      [productDetails.pDesc, productDetails.pPrice, productDetails.pQuantity],
    );

    return res.status(201).json({
      id: result.product_id,
      description: result.description,
      price: result.price,
      stock: result.stock_quantity,
      is_active: result.is_active,
      created_at: result.created_at,
    });
  },
);

// Partially update a product
router.patch(
  "/products/:id",
  JWTAuth,
  requireAdmin,
  adminUpdateProductValidate,
  inputErrhandle,
  async (req, res) => {
    const id = req.params.id;

    const { price, quantity, is_active } = req.body ?? {};

    // Require at least one supported field
    if (
      price === undefined &&
      quantity === undefined &&
      is_active === undefined
    ) {
      return res.status(400).json({
        error: "At least one field must be provided",
      });
    }

    const productUpdate = {
      pPrice: price,
      pQuantity: quantity,
      availability: is_active,
    };

    const updated = await db.oneOrNone(
      `UPDATE products
       SET price = COALESCE($1, price),
           stock_quantity = COALESCE($2, stock_quantity),
           is_active = COALESCE($3, is_active),
           updated_at = NOW()
       WHERE product_id = $4
       RETURNING product_id, description, price,
                 updated_at, stock_quantity, is_active`,
      [
        productUpdate.pPrice,
        productUpdate.pQuantity,
        productUpdate.availability,
        id,
      ],
    );

    if (!updated) {
      return res.status(404).json({
        error: "Product not found",
      });
    }

    return res.status(200).json({
      id: updated.product_id,
      description: updated.description,
      price: updated.price,
      stock: updated.stock_quantity,
      is_active: updated.is_active,
      updated_at: updated.updated_at,
    });
  },
);

// Soft-delete a product
router.delete(
  "/products/:id",
  JWTAuth,
  requireAdmin,
  adminDeleteProductValidate,
  inputErrhandle,
  async (req, res) => {
    const id = req.params.id;

    const deleted = await db.result(
      `UPDATE products
   SET is_active = FALSE,
       updated_at = NOW()
   WHERE product_id = $1
     AND is_active = TRUE`,
      [id],
    );

    if (deleted.rowCount === 0) {
      return res.status(404).json({
        error: "Product not found",
      });
    }

    return res.status(204).end();
  },
);

export default router;
