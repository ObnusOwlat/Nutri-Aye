# Nutri Aye

A JavaScript application for nutrition practice workflows, with a Node.js/Express backend and SQLite storage. It organizes patient records, recipes, nutrition calculations, weekly meal plans, and internal billing. The interface is in Spanish.

## Architecture

The server serves both the web interface and API. Data is stored in SQLite on the server; the browser keeps an in-memory copy loaded from the API. This version does not use localStorage as its primary database and is not described as an offline-first application.

Organization-scoped records, role-based permissions, soft deactivation, and an audit log are implementation characteristics, not a security certification or a claim of regulatory compliance.

## Stack

- HTML, CSS, and JavaScript in the browser, without a frontend build step.
- Node.js 22.9 or later, Express, and SQLite through better-sqlite3.
- Zod validation, Helmet, request rate limiting, and Pino logging.
- node:test and Supertest for API tests.

## Run locally

From a local copy of the repository:

```bash
cd backend
npm install
npm start
```

Open http://127.0.0.1:3001. On first use, create the organization and administrator through the setup screen. Manage other users from the application.

The server creates a local SQLite database and applies numbered schema migrations at startup. Review the repository's .env example before changing HOST, PORT, or DB_PATH. Keep the server bound to localhost unless deployment requirements and access controls have been reviewed.

## Development

```bash
cd backend
npm run dev
npm test
```

A test command is not a claim that a specific number of tests pass. Run the suite in the intended environment before making a release claim.

## Structure

```text
backend/
  server.js
  src/
    app.js
    db/
    repos/
    routes/
    validation/
    audit/
    backup/
  test/
frontend/public/
foods-data/
tools/
```

## Demo and food data

Use fictional records only. After initial setup, backend/seed-demo.js can add fictional patients and recipes; some recipes depend on the food catalog, which needs separate preparation. Starting the server alone does not load the full USDA catalog.

The project includes USDA FoodData Central import tooling and Spanish translations. Review the import scripts before running an import. Never commit patient databases, exports, backups, or credentials.

## Status

Personal project, built and maintained by Ariel Espinoza. This public copy is a snapshot for portfolio purposes: deployment files, installer and internal test reports are not included, and the history starts here.

## License

No license is granted. The source is published for review only; all rights reserved.

