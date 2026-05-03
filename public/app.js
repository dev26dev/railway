const state = {
  token: localStorage.getItem("ttm_token") || "",
  user: null,
  dashboard: null,
  projects: [],
  users: [],
  selectedProjectId: null,
  selectedProject: null,
};

const authPanel = document.getElementById("authPanel");
const appPanel = document.getElementById("appPanel");
const signupForm = document.getElementById("signupForm");
const loginForm = document.getElementById("loginForm");
const projectForm = document.getElementById("projectForm");
const memberForm = document.getElementById("memberForm");
const taskForm = document.getElementById("taskForm");
const refreshButton = document.getElementById("refreshButton");
const logoutButton = document.getElementById("logoutButton");
const projectDetailPanel = document.getElementById("projectDetailPanel");
const toast = document.getElementById("toast");

const adminOnlyElements = Array.from(document.querySelectorAll(".admin-only"));

signupForm.addEventListener("submit", (event) => handleAuth(event, "/api/auth/signup"));
loginForm.addEventListener("submit", (event) => handleAuth(event, "/api/auth/login"));
projectForm.addEventListener("submit", createProject);
memberForm.addEventListener("submit", addMember);
taskForm.addEventListener("submit", createTask);
refreshButton.addEventListener("click", bootstrapApp);
logoutButton.addEventListener("click", logout);

async function api(path, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };

  if (state.token) {
    headers.Authorization = `Bearer ${state.token}`;
  }

  const response = await fetch(path, { ...options, headers });
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    if (response.status === 401) {
      logout(false);
    }
    throw new Error(data.error || "Something went wrong.");
  }

  return data;
}

async function handleAuth(event, path) {
  event.preventDefault();
  const formData = new FormData(event.currentTarget);
  const payload = Object.fromEntries(formData.entries());

  try {
    const data = await api(path, {
      method: "POST",
      body: JSON.stringify(payload),
    });

    state.token = data.token;
    state.user = data.user;
    localStorage.setItem("ttm_token", data.token);
    event.currentTarget.reset();
    showToast(data.message || "Signed in successfully.");
    await bootstrapApp();
  } catch (error) {
    showToast(error.message, true);
  }
}

function logout(showMessage = true) {
  state.token = "";
  state.user = null;
  state.dashboard = null;
  state.projects = [];
  state.selectedProjectId = null;
  state.selectedProject = null;
  localStorage.removeItem("ttm_token");
  render();

  if (showMessage) {
    showToast("You have been logged out.");
  }
}

async function bootstrapApp() {
  if (!state.token) {
    render();
    return;
  }

  try {
    const [auth, projects, dashboard] = await Promise.all([
      api("/api/auth/me"),
      api("/api/projects"),
      api("/api/dashboard"),
    ]);

    state.user = auth.user;
    state.projects = projects.projects;
    state.dashboard = dashboard;

    if (state.user.role === "admin") {
      const usersData = await api("/api/users");
      state.users = usersData.users;
    } else {
      state.users = [];
    }

    const selectedStillExists = state.projects.some(
      (project) => project.id === state.selectedProjectId,
    );

    if (!selectedStillExists) {
      state.selectedProjectId = state.projects[0]?.id || null;
    }

    if (state.selectedProjectId) {
      await loadProject(state.selectedProjectId);
    } else {
      state.selectedProject = null;
    }

    render();
  } catch (error) {
    showToast(error.message, true);
  }
}

async function loadProject(projectId) {
  const data = await api(`/api/projects/${projectId}`);
  state.selectedProject = data.project;
  state.selectedProjectId = data.project.id;
}

async function createProject(event) {
  event.preventDefault();
  const formData = new FormData(event.currentTarget);
  const payload = Object.fromEntries(formData.entries());

  try {
    await api("/api/projects", {
      method: "POST",
      body: JSON.stringify(payload),
    });

    event.currentTarget.reset();
    showToast("Project created.");
    await bootstrapApp();
  } catch (error) {
    showToast(error.message, true);
  }
}

async function addMember(event) {
  event.preventDefault();
  if (!state.selectedProjectId) {
    return;
  }

  const formData = new FormData(event.currentTarget);
  const payload = { userId: Number(formData.get("userId")) };

  try {
    await api(`/api/projects/${state.selectedProjectId}/members`, {
      method: "POST",
      body: JSON.stringify(payload),
    });

    event.currentTarget.reset();
    showToast("Member added.");
    await bootstrapApp();
  } catch (error) {
    showToast(error.message, true);
  }
}

async function removeMember(userId) {
  if (!confirm("Remove this member from the project?")) {
    return;
  }

  try {
    await api(`/api/projects/${state.selectedProjectId}/members/${userId}`, {
      method: "DELETE",
    });

    showToast("Member removed.");
    await bootstrapApp();
  } catch (error) {
    showToast(error.message, true);
  }
}

async function createTask(event) {
  event.preventDefault();
  if (!state.selectedProjectId) {
    return;
  }

  const formData = new FormData(event.currentTarget);
  const payload = Object.fromEntries(formData.entries());
  payload.assignedTo = payload.assignedTo ? Number(payload.assignedTo) : null;

  try {
    await api(`/api/projects/${state.selectedProjectId}/tasks`, {
      method: "POST",
      body: JSON.stringify(payload),
    });

    event.currentTarget.reset();
    document.getElementById("taskAssignSelect").value = "";
    showToast("Task created.");
    await bootstrapApp();
  } catch (error) {
    showToast(error.message, true);
  }
}

async function updateTaskStatus(taskId, status) {
  try {
    await api(`/api/tasks/${taskId}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });

    showToast("Task updated.");
    await bootstrapApp();
  } catch (error) {
    showToast(error.message, true);
  }
}

async function deleteTask(taskId) {
  if (!confirm("Delete this task?")) {
    return;
  }

  try {
    await api(`/api/tasks/${taskId}`, { method: "DELETE" });
    showToast("Task deleted.");
    await bootstrapApp();
  } catch (error) {
    showToast(error.message, true);
  }
}

function selectProject(projectId) {
  state.selectedProjectId = projectId;
  bootstrapApp();
}

function render() {
  const isAuthenticated = Boolean(state.user && state.token);
  authPanel.classList.toggle("hidden", isAuthenticated);
  appPanel.classList.toggle("hidden", !isAuthenticated);

  const heroRole = document.getElementById("heroRole");
  const heroUser = document.getElementById("heroUser");

  if (!isAuthenticated) {
    heroRole.textContent = "Not signed in";
    heroUser.textContent = "Sign up to create the first admin account.";
    return;
  }

  heroRole.textContent = `${state.user.role.toUpperCase()} access`;
  heroUser.textContent = `${state.user.name} | ${state.user.email}`;

  adminOnlyElements.forEach((element) => {
    element.classList.toggle("hidden", state.user.role !== "admin");
  });

  renderSummaryCards();
  renderProjects();
  renderOverdue();
  renderProjectDetail();
}

function renderSummaryCards() {
  const container = document.getElementById("summaryCards");
  const summary = state.dashboard?.summary || {
    totalTasks: 0,
    todo: 0,
    inProgress: 0,
    done: 0,
    overdue: 0,
  };

  const cards = [
    ["Total Tasks", summary.totalTasks],
    ["To Do", summary.todo],
    ["In Progress", summary.inProgress],
    ["Done", summary.done],
    ["Overdue", summary.overdue],
  ];

  container.innerHTML = cards
    .map(
      ([label, value]) => `
        <article class="card">
          <span>${label}</span>
          <strong>${value}</strong>
        </article>
      `,
    )
    .join("");
}

function renderProjects() {
  const list = document.getElementById("projectsList");
  const badge = document.getElementById("projectCountBadge");
  badge.textContent = String(state.projects.length);

  if (!state.projects.length) {
    list.innerHTML = `<p class="empty">No projects yet.</p>`;
    return;
  }

  list.innerHTML = state.projects
    .map(
      (project) => `
        <button class="project-item ${project.id === state.selectedProjectId ? "active" : ""}" data-project-id="${project.id}">
          <div class="project-row">
            <strong>${escapeHtml(project.name)}</strong>
            <span class="badge">${project.tasksCount}</span>
          </div>
          <p>${escapeHtml(project.description || "No description")}</p>
          <p>${project.membersCount} members | ${project.completedCount} done | ${project.overdueCount} overdue</p>
        </button>
      `,
    )
    .join("");

  list.querySelectorAll("[data-project-id]").forEach((button) => {
    button.addEventListener("click", () => selectProject(Number(button.dataset.projectId)));
  });
}

function renderOverdue() {
  const list = document.getElementById("overdueList");
  const badge = document.getElementById("overdueBadge");
  const overdue = state.dashboard?.overdueTasks || [];

  badge.textContent = String(overdue.length);

  if (!overdue.length) {
    list.innerHTML = `<p class="empty">No overdue tasks right now.</p>`;
    return;
  }

  list.innerHTML = overdue
    .map(
      (task) => `
        <div class="compact-item">
          <div>
            <strong>${escapeHtml(task.title)}</strong>
            <p>${escapeHtml(task.projectName)} | ${task.assigneeName || "Unassigned"}</p>
          </div>
          <span class="badge danger">${formatDate(task.dueDate)}</span>
        </div>
      `,
    )
    .join("");
}

function renderProjectDetail() {
  if (!state.selectedProject) {
    projectDetailPanel.classList.add("hidden");
    return;
  }

  projectDetailPanel.classList.remove("hidden");

  document.getElementById("projectTitle").textContent = state.selectedProject.name;
  document.getElementById("projectDescription").textContent =
    state.selectedProject.description || "No description added.";
  document.getElementById("projectMeta").textContent = `Owner: ${state.selectedProject.ownerName}`;
  document.getElementById("memberCountBadge").textContent = String(state.selectedProject.members.length);
  document.getElementById("taskCountBadge").textContent = String(state.selectedProject.tasks.length);

  renderMembers();
  renderTaskFormOptions();
  renderTasksTable();
}

function renderMembers() {
  const list = document.getElementById("membersList");
  const select = document.getElementById("memberSelect");
  const currentMemberIds = new Set(state.selectedProject.members.map((member) => member.id));
  const availableUsers = state.users.filter((user) => !currentMemberIds.has(user.id));

  list.innerHTML = state.selectedProject.members
    .map(
      (member) => `
        <div class="member-pill">
          <div>
            <strong>${escapeHtml(member.name)}</strong>
            <p>${escapeHtml(member.email)} | ${member.role}</p>
          </div>
          ${
            state.user.role === "admin" && member.id !== state.selectedProject.ownerId
              ? `<button class="ghost" data-remove-member="${member.id}">Remove</button>`
              : ""
          }
        </div>
      `,
    )
    .join("");

  list.querySelectorAll("[data-remove-member]").forEach((button) => {
    button.addEventListener("click", () => removeMember(Number(button.dataset.removeMember)));
  });

  if (!availableUsers.length) {
    select.innerHTML = `<option value="">No more users available</option>`;
    select.disabled = true;
  } else {
    select.disabled = false;
    select.innerHTML = availableUsers
      .map((user) => `<option value="${user.id}">${escapeHtml(user.name)} (${escapeHtml(user.email)})</option>`)
      .join("");
  }
}

function renderTaskFormOptions() {
  const assignSelect = document.getElementById("taskAssignSelect");
  assignSelect.innerHTML = `<option value="">Unassigned</option>${state.selectedProject.members
    .map((member) => `<option value="${member.id}">${escapeHtml(member.name)}</option>`)
    .join("")}`;
}

function renderTasksTable() {
  const wrap = document.getElementById("tasksTableWrap");
  const tasks = state.selectedProject.tasks;

  if (!tasks.length) {
    wrap.innerHTML = `<p class="empty">No tasks in this project yet.</p>`;
    return;
  }

  wrap.innerHTML = `
    <table class="task-table">
      <thead>
        <tr>
          <th>Title</th>
          <th>Assignee</th>
          <th>Status</th>
          <th>Priority</th>
          <th>Due</th>
          <th>Action</th>
        </tr>
      </thead>
      <tbody>
        ${tasks
          .map((task) => {
            const canUpdate =
              state.user.role === "admin" || task.assignedTo === state.user.id;
            return `
              <tr>
                <td>
                  <strong>${escapeHtml(task.title)}</strong>
                  <p>${escapeHtml(task.description || "No description")}</p>
                </td>
                <td>${task.assigneeName || "Unassigned"}</td>
                <td>
                  ${
                    canUpdate
                      ? `
                    <select data-status-task="${task.id}">
                      <option value="todo" ${task.status === "todo" ? "selected" : ""}>To Do</option>
                      <option value="in_progress" ${task.status === "in_progress" ? "selected" : ""}>In Progress</option>
                      <option value="done" ${task.status === "done" ? "selected" : ""}>Done</option>
                    </select>
                  `
                      : `<span class="status ${task.status}">${task.status.replace("_", " ")}</span>`
                  }
                </td>
                <td>${task.priority}</td>
                <td>${task.dueDate ? formatDate(task.dueDate) : "No due date"}</td>
                <td>
                  ${
                    state.user.role === "admin"
                      ? `<button class="ghost" data-delete-task="${task.id}">Delete</button>`
                      : "-"
                  }
                </td>
              </tr>
            `;
          })
          .join("")}
      </tbody>
    </table>
  `;

  wrap.querySelectorAll("[data-status-task]").forEach((select) => {
    select.addEventListener("change", () =>
      updateTaskStatus(Number(select.dataset.statusTask), select.value),
    );
  });

  wrap.querySelectorAll("[data-delete-task]").forEach((button) => {
    button.addEventListener("click", () => deleteTask(Number(button.dataset.deleteTask)));
  });
}

function formatDate(value) {
  if (!value) {
    return "";
  }

  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

let toastTimer;
function showToast(message, isError = false) {
  toast.textContent = message;
  toast.classList.remove("hidden");
  toast.style.background = isError ? "rgba(185, 61, 52, 0.96)" : "rgba(22, 32, 33, 0.96)";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add("hidden"), 2600);
}

bootstrapApp();
