import { Router } from "express";
import { query, validationResult } from "express-validator";
import requireAdmin from "../middleware/requireAdmin";
import JWTAuth from "../middleware/jwtmiddleware";
import {
  adminProductValidate,
  adminUpdateProductValidate,
  adminDeleteProductValidate,
  inputErrhandle,
} from "../validation/admin_validation";
import db from "../database/postgres";
import { ExpressValidator } from "express-validator";
const router = Router();

//ADMINSTRATIVE operations

//admin paths
//route in here all require admin access
//verify token like anyone else(AuthN), then check role (AuthZ)
//express json parses incoming json to js types
//should i set the role attribute in the jwt payload or get from the db
router.post(
  "/admin/products",
  JWTAuth,
  requireAdmin,
  adminProductValidate, //charactersitics of products
  inputErrhandle,
  async (req, res) => {
    //error handling of input validtion
    //extract
    const { desc, price, stk_quantity } = req.body;

    //build an obj
    const productDetails = {
      pDesc: desc,
      pPrice: price,
      pQuantity: stk_quantity,
    };

    //insertion into database
    //return a response confirm resource creation
    //is_active reamins true by default
    const result = await db.one(
      `INSERT INTO 
      products(description, price, stock_quantity) 
      VALUES ($1,$2,$3) 
      RETURNING product_id, description,price, created_at,stock_quantity`,
      [productDetails.pDesc, productDetails.pPrice, productDetails.pQuantity],
    );

    //return a response confirm resource creation for admin
    return res.status(201).send({
      id: result.product_id,
      description: result.description,
      time_create: result.created_at,
      quantity: result.stock_quantity,
    });
  },
);

//changr specific fields not all of em
//for now change price,change stock,maybe
//adminstrator updates inventory and performs stock correction and price changes, but not when the customers is ordering
//set a threshold for checking the stock of products ??
//using path param to identify the product resource
//should set a stock threshold so when the stock reaches a specific amount, it will restock
//maybe an alter or trigger and decide what do ltrw
router.patch(
  "/admin/products/:id",
  JWTAuth,
  requireAdmin,
  adminUpdateProductValidate,
  inputErrhandle,
  async (req, res) => {
    //change specific attributes of a procuct
    const id = req.params.id; //parse as strings
    //optional, at least one need to change,
    //if one of the fields are omitted intentionaly
    //then JS converts that undefined value into SQL NULL
    //which is checked within COALESCE and if null using existing value
    //these values are allowed to be undefined, setting optional using expess validator
    //if value not provided, opitional skips validation
    const { price, quantity, isActive } = req.body;

    const productUpdate = {
      pPrice: price,
      pQuantity: quantity,
      availability: isActive,
    };

    //there should be changes to quantity and price, like should i add
    //or just overwrite the value like this
    //for now just reassignment
    //the stock will update if a there is a user order, or cancell incremetn and decrement
    //admin has the privilage to upate product availability as well, activate and deactivate a product
    //is active is optional in this case, as the admin can update other fields
    //use coalesce for making columns to be updated optional, if null use existinf value
    //so if the admin did not supply a value as it is optional
    //the existing value in the db will be used if it is null
    //if first value not null,  use the new , else NULL, use existinf value
    //even if one of the value were not passed to the update columsn, still need to include
    //as it would confuse the formatting,
    //passing only three elements would leave $4 without a matchiing parameter and cause a formatting error
    //we should enforce that at least the admin need to provide one field
    const updated = await db.oneOrNone(
      `UPDATE products 
       SET price = COALESCE ($1, price),
       stock_quantity = COALESCE ($2, stock_quantity),
       is_active = COALESCE ($3, is_active)
       WHERE product_id = $4
       RETURNING product_id, 
       description, price, 
       updated_at, stock_quantity`,
      [
        productUpdate.pPrice,
        productUpdate.pQuantity,
        productUpdate.availability,
        id,
      ],
    );

    //product cannot be found
    if (updated === null) {
      return res.status(404).send({
        error: "Product not found",
      });
    }

    //confirm update suvvessful
    return res.status(200).send({
      id: updated.product_id,
      description: updated.description,
      price: updated.price,
      timeUpdated: updated.updated_at,
    });
  },
);

//delete entire products
//admin delete products, products deleted
//soft deletion for now , add is active to products to update the status of products

router.delete(
  "/admin/products/:id",
  JWTAuth,
  requireAdmin,
  adminDeleteProductValidate,
  inputErrhandle, //before controllers logic
  async (req, res) => {
    const id = req.params.id;

    //delete operation
    //enforece delete constraint  as cart items and order items are referencing it
    //cause if one product is deleted then the rrference is gone
    const deleted = await db.result(
      "UPDATE products SET is_active = FALSE WHERE id = $1",
      id,
    );

    //no update performed
    if (deleted.rowCount === 0) {
      return res.status(404).send({
        error: "Not found",
      });
    }

    return res.status(204).send({
      message: "Successful deletion",
    });
  },
);

export default adminRouter;
