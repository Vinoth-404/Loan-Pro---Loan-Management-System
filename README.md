# Loan Pro Management

Private Finance Management System built with React, Vite, Tailwind CSS, Node.js, Express, and MySQL.

## Project Structure

```text
Loan_Pro/
├── frontend/   # React + Vite + Tailwind CSS client application
├── backend/    # Node.js + Express REST API server
├── .gitignore
└── README.md
```

## Prerequisites

- Node.js (v18+ recommended; verified with v24.21.0)
- npm (verified with v11.19.0)
- MySQL (for upcoming database integration phases)

---

## Backend Setup (`backend/`)

1. Navigate to the backend directory and install dependencies:
   ```bash
   cd backend
   npm install
   ```

2. Configure environment variables:
   - Copy `.env.example` to `.env` (already initialized for local development):
     ```env
     PORT=5000
     NODE_ENV=development
     CORS_ORIGIN=http://localhost:5173
     ```

3. Run the backend server:
   - Development mode (with Nodemon):
     ```bash
     npm run dev
     ```
   - Production mode:
     ```bash
     npm start
     ```
   - Automated tests (runs against isolated `loan_pro_test` database):
     ```bash
     npm test
     ```
   - Authorized missing-Admin recovery (CLI-only, when installation is initialized but no active Admin exists):
     ```bash
     npm run recover:admin
     ```

4. Verify the health-check endpoint:
   - `GET http://localhost:5000/api/health`

---

## Frontend Setup (`frontend/`)

1. Navigate to the frontend directory and install dependencies:
   ```bash
   cd frontend
   npm install
   ```

2. Configure environment variables:
   - Copy `.env.example` to `.env` (already initialized for local development):
     ```env
     VITE_API_BASE_URL=http://localhost:5000/api
     ```

3. Run the frontend development server:
   ```bash
   npm run dev
   ```
   - Default URL: `http://localhost:5173`

4. Other useful scripts:
   - Production build: `npm run build`
   - Lint check: `npm run lint`
   - Preview build: `npm run preview`
