# Hotel and restaurant management

The React application and Express API share one MongoDB deployment. The current dining workflow connects a table QR code, a guest's browser receipt, the kitchen queue, cash or Razorpay collection, and a post-service review. The hotel room and reservation modules are scheduled for the hotel feature phase.

## Apply this update

Use the project root that contains both `backend/` and `frontend/`. Create files marked **NEW** and replace files marked **MODIFIED** at the exact relative path shown in the file list. The two `.env.example` files are templates. Keep your private environment files separate.

Apply the full set to a development copy first. The order flow uses matching changes across models, controllers, authentication, QR checkout and the client. Keep a copy of the previous code and a database snapshot before migrating a deployed property.

## Dependencies and configuration

Use Node.js 24 and npm. A MongoDB replica set or a sharded cluster is required for transactions. A local standalone MongoDB process cannot run the booking-independent order, settlement, stock or tenant transactions in this release. MongoDB Atlas is another option.

Run these two commands from the project root in Git Bash. Both use the dependency versions already in your lockfiles.

```bash
(cd backend && npm ci)
(cd frontend && npm ci)
```

For a fresh development checkout, create the environment files if missing.

```bash
test -f backend/.env || cp backend/.env.example backend/.env
test -f frontend/.env || cp frontend/.env.example frontend/.env
```

| Setting | Value to supply |
| --- | --- |
| `MONGODB_URI` | Connection string including the intended database name and replica-set settings. For Atlas use a dedicated application database. |
| `JWT_SECRET` and `JWT_REFRESH_SECRET` | Two independent random secrets. Store the first generated line in the first field and the second in the second field. |
| `FRONTEND_URL` | The browser's exact origin, such as `http://localhost:5173` in development. Use HTTPS in production. |
| `PORT` | Defaults to 5000. The development proxy targets this port. |
| `VITE_API_URL` | Use `/api/v1` for same-origin routing. Remove a previous hardcoded localhost override when deploying. |
| `VITE_SOCKET_URL` | Leave unset to use the page origin. Proxy `/socket.io` with WebSocket upgrade support. |
| `TRUSTED_PROXY` | Leave blank on direct connections. Behind your own reverse proxy, enter only its actual IP addresses or CIDRs. |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Optional server-side merchant defaults shared by properties that use that merchant. For separate settlements, use complete, distinct property merchant credentials and provision them privately. |
| `RAZORPAY_WEBHOOK_SECRET` | The secret configured on the provider endpoint for this deployment. This version expects one webhook signing secret per deployment. |
| `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD` | Required only for initial administrator creation. Clear the bootstrap password from the environment after use. |

Generate the two JWT secrets locally.

```bash
node -e "const c = require('node:crypto'); for (let i = 0; i < 2; i++) console.log(c.randomBytes(48).toString('hex'))"
```

The original archive contained private configuration and published demo passwords. Rotate any credentials from that archive used outside local development, including the database user and any enabled merchant or token-signing keys. Existing seeded staff accounts retain their old password hashes until their passwords are changed. Use the provider's rotation procedure for merchant credentials so existing payments remain reconcilable.

## Migrate and start

Stop the previous server and background writers before the index migration. Use the latest backup or staging copy for the first pass. Run in `backend/`.

```bash
cd backend
npm run db:check
npm run db:migrate
npm test
npm run dev
```

`db:check` prints the index plan. `db:migrate` creates missing schema indexes, verifies the three recognized obsolete sparse index definitions, installs replacements, then removes those obsolete indexes. Existing users, orders and payments are retained. Duplicate provider identifiers or multiple active sessions for one table can block unique-index creation. Review the conflicting records against the actual transactions, correct them on the database copy, then rerun the migration. On startup the API checks index readiness and MongoDB topology.

For a fresh installation, configure the bootstrap credentials and run `npm run admin:create` once from `backend/`. Sign in as that administrator, create a subscription plan, then create a property and its owner. For existing installations, sign in again with the actual email and password. Supply the property slug when the same email exists at multiple properties.

Start the interface from a second terminal at the project root.

```bash
cd frontend
npm run dev
```

Open `http://localhost:5173/login`. `GET /api/v1/health` reports liveness and `GET /api/v1/ready` tests the database connection. `GET /api/v1/openapi.json` lists the v1 routes and documents the key order, checkout, adjustment, and settings request bodies. To build the frontend locally, run `npm run build` in `frontend/`.

## Check one real dining flow

1. Sign in as the owner. Create an available menu item in an active category, create a table, and open its generated QR link in a separate browser profile. For a test on a phone use a reachable origin in `FRONTEND_URL` and regenerate any QR links created against localhost. The local Vite server can be started with `npm run dev -- --host 0.0.0.0` on your trusted development network.
2. Order an item using cash or pay at counter. Reload the guest page in the same tab and open the receipt. The guest identity lives in an HttpOnly cookie. The tab remembers the latest receipt ID. Pre-update orders remain available to staff. They have no guest identity to restore.
3. Accept the ticket, start preparation, mark it ready and served. When a recipe has automatic deduction enabled, the first transition to preparing posts its ingredients. An insufficient balance stops that transition. Optional recipes and cost tracking use the inventory and recipe APIs.
4. Collect the cash once. The guest receipt should show paid, the staff dashboard should include the amount, and a served or completed order should allow a review when reviews are enabled. Closing an order requires collection.
5. To test online checkout, supply the Razorpay **test** merchant pair and webhook secret, then enable `enableOnlinePayment` using the owner's authenticated `PUT /api/v1/tenants/me/settings`. Use a public HTTPS webhook URL ending in `/api/v1/payments/webhook` and subscribe to `payment.captured`. Complete one INR checkout in test mode and check it produces one captured payment even if both the callback and webhook arrive. The receipt's pay button retries that order.
6. If the gateway accepts a checkout but the reply is lost, retry the same receipt. The API looks up the provider order by receipt. If it cannot confirm the gateway state, inspect the receipt in Razorpay and reconcile the existing payment record before collecting money again. Refunds and split tenders are outside this delivery.

## Automated checks

From `backend/`, `npm test` starts a local HTTP server and runs the database-independent tests. For transaction coverage, supply a disposable MongoDB replica set. The integration suite uses a uniquely named test database and removes it on completion. The database user needs permission to create and drop that temporary database.

For a local test replica set already running on port 27017, use Git Bash.

```bash
TEST_MONGODB_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0' npm run test:db
```

The integration suite exercises onboarding rollback and replay, token rotation and revocation, QR ordering, guest receipt ownership, duplicate requests, concurrent cash collection, and stock deduction under contention. Hotel reservation tests belong to the later room and booking module.

## Optional demo seed

For demo use only, point `MONGODB_URI` at a separate database whose name ends in `_demo`. Set a unique `DEMO_STAFF_PASSWORD` of at least 12 characters, run the migration against that database, then run `npm run seed` in `backend/`. It creates sample menus, tables and staff there. The login screen uses real accounts, and a fresh property's order history starts empty.

## Deployment scope

Run a single API and Socket.IO process for this phase. The outbox persists committed order events for delivery. Staff screens and guest receipts also reload from the API. Multi-instance broadcasts and shared rate-limit storage need a shared adapter before horizontal scaling. Use the same site for the frontend and the API to support the current cookie settings.

The kitchen, reception, waiter, cashier, chef, owner, manager and revenue views reuse existing screens. Housekeeping staff can sign in and view their account. The room board and task workflow come with the hotel module. This delivery does not implement subscriptions collected by a payment provider, hotel folios, PDF invoices, S3 uploads, outbound messaging, or the premium frontend redesign.