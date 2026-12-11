# Modular monolith

The application is still one Express process and one PostgreSQL connection pool. Modules are organised by business capability, not by technical layer. Existing URLs, request/response shapes, SQL, authentication middleware order and Stripe raw-body parsing are preserved.

- **auth**: registration, login, JWT and role middleware. Its validation formatter still removes submitted values.
- **products**: public search and administrator catalogue operations.
- **cart**: cart retrieval and item mutations.
- **orders**: order HTTP handlers, order creation service, order-item insertion query helper, grouping and validation.
- **payments**: checkout, Stripe client, webhook handling.
- **database** and **middleware**: shared infrastructure and generic HTTP error handling.

Routes register Express middleware and named controllers. The order creation service owns the existing transaction and returns its result to the controller, which responds after commit. The repository helper builds the bulk order-item insertion SQL. Other modules retain their existing direct SQL in controllers to avoid an unnecessary rewrite.

The database is shared: the order service intentionally touches cart, product and order tables in one transaction, and payments reads orders and updates payment/order state. This is a feature-first modular monolith, not strict database ownership or independently deployable services. Future extraction of transaction-aware module APIs should pass the same transaction context rather than opening independent transactions.

## Existing routes

Public prefixes are unchanged: /auth, /products, /admin, /users (cart, orders and checkout), and /webhooks/stripe. The webhook router stays before express.json(). The seed script and server entry point keep their existing paths.

## Validation

Run npm ci and npm test from server/ in a configured environment, then exercise the original endpoints against a test PostgreSQL database and Stripe test mode. No schema changes, package changes or feature changes are part of this refactor. Existing order expiry, payment retry and inventory limitations are not addressed here.
