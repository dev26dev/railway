const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { URL } = require("node:url");
const { DatabaseSync } = require("node:sqlite");

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const APP_SECRET = process.env.APP_SECRET || "local-dev-secret-change-me";
const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = path.join(__dirname, "data");
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, "team-task-manager.db");

fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT,
    owner_id INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS project_members (
    project_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    added_by INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (project_id, user_id),
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (added_by) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    status TEXT NOT NULL CHECK (status IN ('todo', 'in_progress', 'done')) DEFAULT 'todo',
    priority TEXT NOT NULL CHECK (priority IN ('low', 'medium', 'high')) DEFAULT 'medium',
    due_date TEXT,
    assigned_to INTEGER,
    created_by INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
    FOREIGN KEY (assigned_to) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_tasks_project_id ON tasks(project_id);
  CREATE INDEX IF NOT EXISTS idx_tasks_assigned_to ON tasks(assigned_to);
  CREATE INDEX IF NOT EXISTS idx_project_members_user_id ON project_members(user_id);
`);

const countUsersStmt = db.prepare("SELECT COUNT(*) AS count FROM users");
const userByEmailStmt = db.prepare("SELECT * FROM users WHERE email = ?");
const userByIdStmt = db.prepare("SELECT id, name, email, role, created_at AS createdAt FROM users WHERE id = ?");
const allUsersStmt = db.prepare(`
  SELECT id, name, email, role, created_at AS createdAt
  FROM users
  ORDER BY created_at ASC
`);

const insertUserStmt = db.prepare(`
  INSERT INTO users (name, email, password_hash, password_salt, role, created_at)
  VALUES (?, ?, ?, ?, ?, ?)
`);

const insertProjectStmt = db.prepare(`
  INSERT INTO projects (name, description, owner_id, created_at)
  VALUES (?, ?, ?, ?)
`);

const insertProjectMemberStmt = db.prepare(`
  INSERT OR IGNORE INTO project_members (project_id, user_id, added_by, created_at)
  VALUES (?, ?, ?, ?)
`);

const projectSummaryAllStmt = db.prepare(`
  SELECT
    p.id,
    p.name,
    p.description,
    p.owner_id AS ownerId,
    p.created_at AS createdAt,
    COUNT(DISTINCT pm.user_id) AS membersCount,
    COUNT(DISTINCT t.id) AS tasksCount,
    COUNT(DISTINCT CASE WHEN t.status = 'done' THEN t.id END) AS completedCount,
    COUNT(DISTINCT CASE
      WHEN t.due_date IS NOT NULL
      AND datetime(t.due_date) < datetime('now')
      AND t.status != 'done'
      THEN t.id
    END) AS overdueCount
  FROM projects p
  LEFT JOIN project_members pm ON pm.project_id = p.id
  LEFT JOIN tasks t ON t.project_id = p.id
  GROUP BY p.id
  ORDER BY p.created_at DESC
`);

const projectSummaryByUserStmt = db.prepare(`
  SELECT
    p.id,
    p.name,
    p.description,
    p.owner_id AS ownerId,
    p.created_at AS createdAt,
    COUNT(DISTINCT pm2.user_id) AS membersCount,
    COUNT(DISTINCT t.id) AS tasksCount,
    COUNT(DISTINCT CASE WHEN t.status = 'done' THEN t.id END) AS completedCount,
    COUNT(DISTINCT CASE
      WHEN t.due_date IS NOT NULL
      AND datetime(t.due_date) < datetime('now')
      AND t.status != 'done'
      THEN t.id
    END) AS overdueCount
  FROM project_members pm
  JOIN projects p ON p.id = pm.project_id
  LEFT JOIN project_members pm2 ON pm2.project_id = p.id
  LEFT JOIN tasks t ON t.project_id = p.id
  WHERE pm.user_id = ?
  GROUP BY p.id
  ORDER BY p.created_at DESC
`);

const projectBaseStmt = db.prepare(`
  SELECT
    p.id,
    p.name,
    p.description,
    p.owner_id AS ownerId,
    p.created_at AS createdAt,
    owner.name AS ownerName
  FROM projects p
  JOIN users owner ON owner.id = p.owner_id
  WHERE p.id = ?
`);

const projectMemberCheckStmt = db.prepare(`
  SELECT 1
  FROM project_members
  WHERE project_id = ? AND user_id = ?
`);

const projectMembersStmt = db.prepare(`
  SELECT
    u.id,
    u.name,
    u.email,
    u.role,
    pm.created_at AS joinedAt
  FROM project_members pm
  JOIN users u ON u.id = pm.user_id
  WHERE pm.project_id = ?
  ORDER BY pm.created_at ASC
`);

const projectTasksStmt = db.prepare(`
  SELECT
    t.id,
    t.project_id AS projectId,
    t.title,
    t.description,
    t.status,
    t.priority,
    t.due_date AS dueDate,
    t.assigned_to AS assignedTo,
    t.created_by AS createdBy,
    t.created_at AS createdAt,
    t.updated_at AS updatedAt,
    assignee.name AS assigneeName
  FROM tasks t
  LEFT JOIN users assignee ON assignee.id = t.assigned_to
  WHERE t.project_id = ?
  ORDER BY
    CASE t.status
      WHEN 'todo' THEN 1
      WHEN 'in_progress' THEN 2
      ELSE 3
    END,
    datetime(COALESCE(t.due_date, '2999-12-31')) ASC,
    t.created_at DESC
`);

const insertTaskStmt = db.prepare(`
  INSERT INTO tasks (
    project_id,
    title,
    description,
    status,
    priority,
    due_date,
    assigned_to,
    created_by,
    created_at,
    updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

const taskByIdStmt = db.prepare(`
  SELECT
    t.*,
    p.owner_id AS projectOwnerId
  FROM tasks t
  JOIN projects p ON p.id = t.project_id
  WHERE t.id = ?
`);

const updateTaskAdminStmt = db.prepare(`
  UPDATE tasks
  SET
    title = ?,
    description = ?,
    status = ?,
    priority = ?,
    due_date = ?,
    assigned_to = ?,
    updated_at = ?
  WHERE id = ?
`);

const updateTaskStatusStmt = db.prepare(`
  UPDATE tasks
  SET status = ?, updated_at = ?
  WHERE id = ?
`);

const deleteTaskStmt = db.prepare("DELETE FROM tasks WHERE id = ?");
const deleteMemberStmt = db.prepare("DELETE FROM project_members WHERE project_id = ? AND user_id = ?");

const activeAssignmentsStmt = db.prepare(`
  SELECT COUNT(*) AS count
  FROM tasks
  WHERE project_id = ? AND assigned_to = ? AND status != 'done'
`);

const dashboardSummaryAdminStmt = db.prepare(`
  SELECT
    COUNT(*) AS totalTasks,
    COUNT(CASE WHEN status = 'todo' THEN 1 END) AS todo,
    COUNT(CASE WHEN status = 'in_progress' THEN 1 END) AS inProgress,
    COUNT(CASE WHEN status = 'done' THEN 1 END) AS done,
    COUNT(CASE
      WHEN due_date IS NOT NULL
      AND datetime(due_date) < datetime('now')
      AND status != 'done'
      THEN 1
    END) AS overdue
  FROM tasks
`);

const dashboardSummaryMemberStmt = db.prepare(`
  SELECT
    COUNT(*) AS totalTasks,
    COUNT(CASE WHEN t.status = 'todo' THEN 1 END) AS todo,
    COUNT(CASE WHEN t.status = 'in_progress' THEN 1 END) AS inProgress,
    COUNT(CASE WHEN t.status = 'done' THEN 1 END) AS done,
    COUNT(CASE
      WHEN t.due_date IS NOT NULL
      AND datetime(t.due_date) < datetime('now')
      AND t.status != 'done'
      THEN 1
    END) AS overdue
  FROM tasks t
  JOIN project_members pm ON pm.project_id = t.project_id
  WHERE pm.user_id = ?
`);

const overdueAdminStmt = db.prepare(`
  SELECT
    t.id,
    t.title,
    t.due_date AS dueDate,
    p.name AS projectName,
    assignee.name AS assigneeName
  FROM tasks t
  JOIN projects p ON p.id = t.project_id
  LEFT JOIN users assignee ON assignee.id = t.assigned_to
  WHERE t.due_date IS NOT NULL
    AND datetime(t.due_date) < datetime('now')
    AND t.status != 'done'
  ORDER BY datetime(t.due_date) ASC
  LIMIT 8
`);

const overdueMemberStmt = db.prepare(`
  SELECT
    t.id,
    t.title,
    t.due_date AS dueDate,
    p.name AS projectName,
    assignee.name AS assigneeName
  FROM tasks t
  JOIN project_members pm ON pm.project_id = t.project_id
  JOIN projects p ON p.id = t.project_id
  LEFT JOIN users assignee ON assignee.id = t.assigned_to
  WHERE pm.user_id = ?
    AND t.due_date IS NOT NULL
    AND datetime(t.due_date) < datetime('now')
    AND t.status != 'done'
  ORDER BY datetime(t.due_date) ASC
  LIMIT 8
`);

function nowIso() {
  return new Date().toISOString();
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        reject(new Error("Request body too large."));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!raw) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON body."));
      }
    });
    req.on("error", reject);
  });
}

function json(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(payload));
}

function text(res, statusCode, body, contentType) {
  res.writeHead(statusCode, {
    "Content-Type": `${contentType}; charset=utf-8`,
  });
  res.end(body);
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.pbkdf2Sync(password, salt, 120000, 64, "sha512").toString("hex");
  return { hash, salt };
}

function verifyPassword(password, salt, expectedHash) {
  const actual = crypto.pbkdf2Sync(password, salt, 120000, 64, "sha512");
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function signToken(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto
    .createHmac("sha256", APP_SECRET)
    .update(body)
    .digest("base64url");
  return `${body}.${signature}`;
}

function verifyToken(token) {
  const [body, signature] = String(token || "").split(".");
  if (!body || !signature) {
    return null;
  }

  const expectedSignature = crypto
    .createHmac("sha256", APP_SECRET)
    .update(body)
    .digest("base64url");

  if (signature !== expectedSignature) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!payload.exp || Date.now() > payload.exp) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function getAuthUser(req) {
  const header = req.headers.authorization || "";
  const [, token] = header.match(/^Bearer\s+(.+)$/i) || [];
  if (!token) {
    return null;
  }

  const payload = verifyToken(token);
  if (!payload?.sub) {
    return null;
  }

  return userByIdStmt.get(payload.sub) || null;
}

function issueAuth(user) {
  const safeUser = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt || user.created_at,
  };

  const token = signToken({
    sub: safeUser.id,
    role: safeUser.role,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
  });

  return { token, user: safeUser };
}

function isAdmin(user) {
  return user?.role === "admin";
}

function requireAuth(req, res) {
  const user = getAuthUser(req);
  if (!user) {
    json(res, 401, { error: "Authentication required." });
    return null;
  }
  return user;
}

function requireAdmin(req, res) {
  const user = requireAuth(req, res);
  if (!user) {
    return null;
  }

  if (!isAdmin(user)) {
    json(res, 403, { error: "Admin access required." });
    return null;
  }

  return user;
}

function validateEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(email));
}

function validateStatus(status) {
  return ["todo", "in_progress", "done"].includes(status);
}

function validatePriority(priority) {
  return ["low", "medium", "high"].includes(priority);
}

function sanitizeText(value, maxLength) {
  const textValue = String(value || "").trim();
  return textValue.slice(0, maxLength);
}

function toIsoOrNull(value) {
  if (!value) {
    return null;
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return undefined;
  }
  return date.toISOString();
}

function ensureProjectAccess(projectId, user) {
  const project = projectBaseStmt.get(projectId);
  if (!project) {
    return { error: "Project not found.", status: 404 };
  }

  if (isAdmin(user)) {
    return { project };
  }

  const isMember = Boolean(projectMemberCheckStmt.get(projectId, user.id));
  if (!isMember) {
    return { error: "You do not have access to this project.", status: 403 };
  }

  return { project };
}

function fullProjectPayload(projectId) {
  const project = projectBaseStmt.get(projectId);
  if (!project) {
    return null;
  }

  const members = projectMembersStmt.all(projectId);
  const tasks = projectTasksStmt.all(projectId);
  return { ...project, members, tasks };
}

function serveStatic(req, res, pathname) {
  let filePath = pathname === "/" ? path.join(PUBLIC_DIR, "index.html") : path.join(PUBLIC_DIR, pathname);
  const normalized = path.normalize(filePath);

  if (!normalized.startsWith(PUBLIC_DIR)) {
    text(res, 403, "Forbidden", "text/plain");
    return;
  }

  if (!fs.existsSync(normalized) || fs.statSync(normalized).isDirectory()) {
    filePath = path.join(PUBLIC_DIR, "index.html");
  } else {
    filePath = normalized;
  }

  const ext = path.extname(filePath).toLowerCase();
  const mimeTypes = {
    ".html": "text/html",
    ".css": "text/css",
    ".js": "application/javascript",
    ".json": "application/json",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".svg": "image/svg+xml",
  };

  const body = fs.readFileSync(filePath);
  res.writeHead(200, { "Content-Type": `${mimeTypes[ext] || "application/octet-stream"}; charset=utf-8` });
  res.end(body);
}

async function handleRequest(req, res) {
  const requestUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = requestUrl.pathname;

  try {
    if (pathname === "/api/auth/signup" && req.method === "POST") {
      const body = await parseJsonBody(req);
      const name = sanitizeText(body.name, 80);
      const email = normalizeEmail(body.email);
      const password = String(body.password || "");

      if (name.length < 2) {
        json(res, 400, { error: "Name must be at least 2 characters." });
        return;
      }
      if (!validateEmail(email)) {
        json(res, 400, { error: "Enter a valid email address." });
        return;
      }
      if (password.length < 8) {
        json(res, 400, { error: "Password must be at least 8 characters." });
        return;
      }
      if (userByEmailStmt.get(email)) {
        json(res, 409, { error: "An account with that email already exists." });
        return;
      }

      const role = countUsersStmt.get().count === 0 ? "admin" : "member";
      const { hash, salt } = hashPassword(password);
      const createdAt = nowIso();
      const result = insertUserStmt.run(name, email, hash, salt, role, createdAt);
      const user = userByIdStmt.get(Number(result.lastInsertRowid));

      json(res, 201, {
        ...issueAuth(user),
        message:
          role === "admin"
            ? "Account created. You are the first admin."
            : "Account created successfully.",
      });
      return;
    }

    if (pathname === "/api/auth/login" && req.method === "POST") {
      const body = await parseJsonBody(req);
      const email = normalizeEmail(body.email);
      const password = String(body.password || "");
      const user = userByEmailStmt.get(email);

      if (!user || !verifyPassword(password, user.password_salt, user.password_hash)) {
        json(res, 401, { error: "Invalid email or password." });
        return;
      }

      json(res, 200, {
        ...issueAuth({
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          createdAt: user.created_at,
        }),
        message: "Welcome back.",
      });
      return;
    }

    if (pathname === "/api/auth/me" && req.method === "GET") {
      const user = requireAuth(req, res);
      if (!user) {
        return;
      }
      json(res, 200, { user });
      return;
    }

    if (pathname === "/api/users" && req.method === "GET") {
      const user = requireAdmin(req, res);
      if (!user) {
        return;
      }
      json(res, 200, { users: allUsersStmt.all() });
      return;
    }

    if (pathname === "/api/projects" && req.method === "GET") {
      const user = requireAuth(req, res);
      if (!user) {
        return;
      }
      const projects = isAdmin(user)
        ? projectSummaryAllStmt.all()
        : projectSummaryByUserStmt.all(user.id);
      json(res, 200, { projects });
      return;
    }

    if (pathname === "/api/projects" && req.method === "POST") {
      const user = requireAdmin(req, res);
      if (!user) {
        return;
      }

      const body = await parseJsonBody(req);
      const name = sanitizeText(body.name, 120);
      const description = sanitizeText(body.description, 240);

      if (name.length < 3) {
        json(res, 400, { error: "Project name must be at least 3 characters." });
        return;
      }

      const createdAt = nowIso();
      const result = insertProjectStmt.run(name, description || null, user.id, createdAt);
      const projectId = Number(result.lastInsertRowid);
      insertProjectMemberStmt.run(projectId, user.id, user.id, createdAt);

      json(res, 201, { project: fullProjectPayload(projectId) });
      return;
    }

    const projectDetailMatch = pathname.match(/^\/api\/projects\/(\d+)$/);
    if (projectDetailMatch && req.method === "GET") {
      const user = requireAuth(req, res);
      if (!user) {
        return;
      }
      const projectId = Number(projectDetailMatch[1]);
      const access = ensureProjectAccess(projectId, user);
      if (access.error) {
        json(res, access.status, { error: access.error });
        return;
      }

      json(res, 200, { project: fullProjectPayload(projectId) });
      return;
    }

    const memberAddMatch = pathname.match(/^\/api\/projects\/(\d+)\/members$/);
    if (memberAddMatch && req.method === "POST") {
      const user = requireAdmin(req, res);
      if (!user) {
        return;
      }
      const projectId = Number(memberAddMatch[1]);
      const access = ensureProjectAccess(projectId, user);
      if (access.error) {
        json(res, access.status, { error: access.error });
        return;
      }

      const body = await parseJsonBody(req);
      const targetUserId = Number(body.userId);
      const targetUser = userByIdStmt.get(targetUserId);
      if (!targetUser) {
        json(res, 404, { error: "User not found." });
        return;
      }

      insertProjectMemberStmt.run(projectId, targetUserId, user.id, nowIso());
      json(res, 201, { project: fullProjectPayload(projectId) });
      return;
    }

    const memberDeleteMatch = pathname.match(/^\/api\/projects\/(\d+)\/members\/(\d+)$/);
    if (memberDeleteMatch && req.method === "DELETE") {
      const user = requireAdmin(req, res);
      if (!user) {
        return;
      }
      const projectId = Number(memberDeleteMatch[1]);
      const targetUserId = Number(memberDeleteMatch[2]);
      const access = ensureProjectAccess(projectId, user);
      if (access.error) {
        json(res, access.status, { error: access.error });
        return;
      }
      if (access.project.ownerId === targetUserId) {
        json(res, 400, { error: "The project owner cannot be removed." });
        return;
      }
      if (activeAssignmentsStmt.get(projectId, targetUserId).count > 0) {
        json(res, 400, { error: "Reassign or complete this member's open tasks first." });
        return;
      }

      deleteMemberStmt.run(projectId, targetUserId);
      json(res, 200, { success: true });
      return;
    }

    const taskCreateMatch = pathname.match(/^\/api\/projects\/(\d+)\/tasks$/);
    if (taskCreateMatch && req.method === "POST") {
      const user = requireAdmin(req, res);
      if (!user) {
        return;
      }
      const projectId = Number(taskCreateMatch[1]);
      const access = ensureProjectAccess(projectId, user);
      if (access.error) {
        json(res, access.status, { error: access.error });
        return;
      }

      const body = await parseJsonBody(req);
      const title = sanitizeText(body.title, 120);
      const description = sanitizeText(body.description, 400);
      const priority = sanitizeText(body.priority || "medium", 20);
      const dueDate = toIsoOrNull(body.dueDate);
      const assignedTo = body.assignedTo ? Number(body.assignedTo) : null;

      if (title.length < 3) {
        json(res, 400, { error: "Task title must be at least 3 characters." });
        return;
      }
      if (!validatePriority(priority)) {
        json(res, 400, { error: "Priority must be low, medium, or high." });
        return;
      }
      if (dueDate === undefined) {
        json(res, 400, { error: "Enter a valid due date." });
        return;
      }
      if (
        assignedTo &&
        !projectMemberCheckStmt.get(projectId, assignedTo)
      ) {
        json(res, 400, { error: "Assigned user must be part of the project." });
        return;
      }

      const timestamp = nowIso();
      const result = insertTaskStmt.run(
        projectId,
        title,
        description || null,
        "todo",
        priority,
        dueDate || null,
        assignedTo,
        user.id,
        timestamp,
        timestamp,
      );

      json(res, 201, { taskId: Number(result.lastInsertRowid) });
      return;
    }

    const taskMatch = pathname.match(/^\/api\/tasks\/(\d+)$/);
    if (taskMatch && req.method === "PATCH") {
      const user = requireAuth(req, res);
      if (!user) {
        return;
      }
      const taskId = Number(taskMatch[1]);
      const task = taskByIdStmt.get(taskId);
      if (!task) {
        json(res, 404, { error: "Task not found." });
        return;
      }

      const access = ensureProjectAccess(task.project_id, user);
      if (access.error) {
        json(res, access.status, { error: access.error });
        return;
      }

      const body = await parseJsonBody(req);
      const status = sanitizeText(body.status || task.status, 20);
      if (!validateStatus(status)) {
        json(res, 400, { error: "Status must be todo, in_progress, or done." });
        return;
      }

      if (isAdmin(user)) {
        const title = sanitizeText(body.title || task.title, 120);
        const description = sanitizeText(body.description ?? task.description ?? "", 400);
        const priority = sanitizeText(body.priority || task.priority, 20);
        const dueDate = body.dueDate === undefined ? task.due_date : toIsoOrNull(body.dueDate);
        const assignedTo = body.assignedTo === undefined
          ? task.assigned_to
          : body.assignedTo
            ? Number(body.assignedTo)
            : null;

        if (title.length < 3) {
          json(res, 400, { error: "Task title must be at least 3 characters." });
          return;
        }
        if (!validatePriority(priority)) {
          json(res, 400, { error: "Priority must be low, medium, or high." });
          return;
        }
        if (dueDate === undefined) {
          json(res, 400, { error: "Enter a valid due date." });
          return;
        }
        if (
          assignedTo &&
          !projectMemberCheckStmt.get(task.project_id, assignedTo)
        ) {
          json(res, 400, { error: "Assigned user must be part of the project." });
          return;
        }

        updateTaskAdminStmt.run(
          title,
          description || null,
          status,
          priority,
          dueDate || null,
          assignedTo,
          nowIso(),
          taskId,
        );
        json(res, 200, { success: true });
        return;
      }

      if (task.assigned_to !== user.id) {
        json(res, 403, { error: "Members can only update tasks assigned to them." });
        return;
      }

      updateTaskStatusStmt.run(status, nowIso(), taskId);
      json(res, 200, { success: true });
      return;
    }

    if (taskMatch && req.method === "DELETE") {
      const user = requireAdmin(req, res);
      if (!user) {
        return;
      }
      const taskId = Number(taskMatch[1]);
      const task = taskByIdStmt.get(taskId);
      if (!task) {
        json(res, 404, { error: "Task not found." });
        return;
      }

      deleteTaskStmt.run(taskId);
      json(res, 200, { success: true });
      return;
    }

    if (pathname === "/api/dashboard" && req.method === "GET") {
      const user = requireAuth(req, res);
      if (!user) {
        return;
      }

      const summary = isAdmin(user)
        ? dashboardSummaryAdminStmt.get()
        : dashboardSummaryMemberStmt.get(user.id);
      const overdueTasks = isAdmin(user)
        ? overdueAdminStmt.all()
        : overdueMemberStmt.all(user.id);

      json(res, 200, { summary, overdueTasks });
      return;
    }

    if (pathname.startsWith("/api/")) {
      json(res, 404, { error: "Route not found." });
      return;
    }

    serveStatic(req, res, pathname);
  } catch (error) {
    console.error(error);
    json(res, 500, { error: error.message || "Internal server error." });
  }
}

const server = http.createServer(handleRequest);
server.listen(PORT, HOST, () => {
  console.log(`Team Task Manager running on http://${HOST}:${PORT}`);
});
