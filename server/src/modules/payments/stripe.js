import Stripe from "stripe";

if (!process.env.STRIPE_SECRET_KEY) {
  throw new Error("STRIPE SECRET KEY is required");
}

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

export default stripe;
