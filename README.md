# Fieldwise Backend

Backend API for **Fieldwise** — a real-estate field-team task, attendance and site-visit
tracking system. Built with Node.js, Express, TypeScript and MongoDB (Mongoose).

This service implements the contract defined in `../API_CONTRACT.md` (source of truth for
both this backend and the `office-management-frontend` app).

## Stack

- Node.js + Express + TypeScript
- MongoDB Atlas via Mongoose
- JWT access + refresh tokens (`jsonwebtoken`)
- Password hashing with `bcryptjs`
- Request validation with `zod`
- `helmet` + `morgan` + CORS restricted to `CORS_ORIGIN`

## 1. Prerequisites

- Node.js 18+
- A MongoDB Atlas account (free tier is enough)

## 2. Create a free MongoDB Atlas cluster

1. Go to https://www.mongodb.com/cloud/atlas/register and create a free account.
2. Create a new **free (M0) cluster**.
3. Under **Database Access**, create a database user with a username/password.
4. Under **Network Access**, add your current IP (or `0.0.0.0/0` for local dev only).
5. Click **Connect → Drivers**, copy the connection string. It looks like:
   ```
   mongodb+srv://<user>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority
   ```
6. Add a database name to the path, e.g. `.../fieldwise?retryWrites=true&w=majority`.

## 3. Install & configure

```bash
cd office-management-backend
npm install
cp .env.example .env
```

Edit `.env` and set at minimum:

```
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/fieldwise?retryWrites=true&w=majority
JWT_ACCESS_SECRET=<random string, e.g. `openssl rand -hex 64`>
JWT_REFRESH_SECRET=<another random string>
```

> Note: the server boots fine even without `MONGODB_URI` set (useful for parallel frontend
> development) — but any database-backed route will respond with `503 Database not configured`
> until it is set.

## 4. Seed sample data

```bash
npm run seed
```

This clears existing collections and creates:

- 1 admin, 1 moderator, 3 employees (see printed credentials below)
- 1 team ("Dhaka Field Team")
- 8 sample real-estate tasks spread across all 4 kanban columns (todo / in_progress / review / done)
- 1 sample task comment
- 3 attendance check-ins for today
- 2 sample site visits with notes, images placeholder, and lat/lng

Seeded login credentials (also printed to console after `npm run seed`):

| Role      | Email                       | Password       |
|-----------|------------------------------|----------------|
| admin     | admin@fieldwise.app          | Admin123!      |
| moderator | moderator@fieldwise.app      | Moderator123!  |
| employee  | employee1@fieldwise.app      | Employee123!   |
| employee  | employee2@fieldwise.app      | Employee123!   |
| employee  | employee3@fieldwise.app      | Employee123!   |

## 5. Run

```bash
npm run dev      # ts-node dev server with watch (tsx)
npm run build    # compile TypeScript -> dist/
npm start        # run compiled dist/server.js
npm run typecheck  # tsc --noEmit
```

Server listens on `http://localhost:5000` by default (`PORT` env var). All routes are
prefixed with `/api`.

## 6. Project structure

```
src/
  config/        env loading, MongoDB connection (graceful degrade if unset)
  models/        Mongoose schemas: User, Team, Task, TaskComment, Visit,
                 Attendance, LeaveRequest, Notification, ActivityLog
  middleware/    auth (JWT), rbac (role guard), validate (zod), errorHandler,
                 requireDb (503 guard for DB-backed routes)
  controllers/   route handlers, one file per resource
  routes/        Express routers, one file per resource, mounted under /api
  utils/         jwt helpers, asyncHandler, ApiError, ApiResponse,
                 pagination, activityLog writer
  validators/    zod schemas per resource
  app.ts         Express app wiring (helmet, cors, morgan, routes, error handler)
  server.ts      boot: connect DB, start HTTP server, graceful shutdown
  seed.ts        seed script (npm run seed)
```

## 7. Response shape

All endpoints return:

```json
{ "success": true, "data": {}, "message": "" }
{ "success": false, "message": "error text", "errors": [] }
```

List endpoints additionally return a `pagination` object:

```json
{ "success": true, "data": [...], "message": "OK", "pagination": { "page": 1, "limit": 20, "total": 42, "totalPages": 3 } }
```

Use `?page=1&limit=20` query params on list endpoints (defaults: page=1, limit=20, max limit=100).

## 8. Roles & access control

- `admin` — full access to everything.
- `moderator` — scoped to their own team (users, tasks, attendance, leave requests, reports).
- `employee` — scoped to their own data (assigned tasks, own attendance/visits/leave requests).

Enforced via `authenticate` (JWT verification) + `requireRole(...)` middleware, with
additional ownership/team checks inside controllers where needed.

## 9. Smoke test with curl

Make sure the server is running (`npm run dev`) and you've seeded data (`npm run seed`).

```bash
# 1. Log in as admin
curl -s -X POST http://localhost:5000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@fieldwise.app","password":"Admin123!"}' | tee /tmp/login.json

# 2. Extract the access token (requires `jq`; or copy it manually from the response above)
TOKEN=$(jq -r '.data.accessToken' /tmp/login.json)

# 3. Call a protected route with the token
curl -s http://localhost:5000/api/auth/me \
  -H "Authorization: Bearer $TOKEN"

# 4. Hit the dashboard overview (admin/moderator only)
curl -s http://localhost:5000/api/dashboard/overview \
  -H "Authorization: Bearer $TOKEN"

# 5. List tasks (kanban board data)
curl -s "http://localhost:5000/api/tasks?status=todo" \
  -H "Authorization: Bearer $TOKEN"

# 6. Health check (no auth required)
curl -s http://localhost:5000/api/health
```

## 10. Notes

- Passwords are never returned in API responses (`passwordHash` is stripped via a `toJSON`
  transform on the `User` model and excluded from queries by default with `select: false`).
- Mutating routes (task create/update, user create, attendance check-in/out, leave review,
  etc.) write an entry to the `ActivityLog` collection for audit purposes.
- `bcryptjs` (pure JS) is used instead of native `bcrypt` to avoid native-compilation issues
  across environments; the API (hash/compare, cost factor) is compatible.
