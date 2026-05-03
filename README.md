# Team Task Manager

Team Task Manager is a full-stack web app for managing projects, assigning tasks, and tracking progress with role-based access control.

## Features

- Signup and login with hashed passwords
- Automatic `Admin` role for the first account and `Member` role for later accounts
- Project creation and team member assignment
- Task creation, assignment, due dates, and status updates
- Dashboard with totals, progress breakdown, and overdue tasks
- SQLite database with relationships and validation
- Railway-ready deployment using Docker

## Tech Stack

- Backend: Node.js built-in HTTP server
- Database: SQLite via `node:sqlite`
- Frontend: Vanilla HTML, CSS, and JavaScript
- Deployment: Railway with Docker

## Local Run

Use Node.js `24+`.

```bash
node server.js
```

Then open:

```text
http://localhost:3000
```

## Environment Variables

- `PORT`: Optional server port, defaults to `3000`
- `APP_SECRET`: Optional token signing secret, defaults to a local development secret
- `DB_PATH`: Optional SQLite file path if you want to point the app to a different database file

## Default Access Model

- The first registered user becomes `Admin`
- Every later signup becomes `Member`
- `Admin` can create projects, add/remove members, create/edit/delete tasks, and view all data
- `Member` can access only projects they belong to and can update the status of tasks assigned to them

## Railway Deployment

1. Push this project to GitHub.
2. Create a new Railway project.
3. Choose `Deploy from GitHub repo`.
4. Railway will detect the included `Dockerfile`.
5. Set `APP_SECRET` in Railway variables.
6. Deploy and open the generated public URL.

The app stores its SQLite database in `/app/data/team-task-manager.db` inside the deployed container. For production persistence on Railway, attach a volume and mount it to `/app/data`.

## Resetting Local Data

If you want a fresh first-admin signup locally, point `DB_PATH` to a new file or remove the current SQLite file before restarting the app.
