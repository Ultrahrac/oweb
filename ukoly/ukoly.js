const API_URL = '/api/tasks';
const viewHome = document.getElementById('view-home');
const viewCreate = document.getElementById('view-create');
const viewDatabase = document.getElementById('view-database');
const taskForm = document.getElementById('task-form');
const taskList = document.getElementById('task-list');
const taskMessage = document.getElementById('task-message');
const databaseMessage = document.getElementById('database-message');

function showView(target) {
    viewHome.hidden = target !== 'home';
    viewCreate.hidden = target !== 'create';
    viewDatabase.hidden = target !== 'database';
}

document.getElementById('open-create-btn').addEventListener('click', () => {
    taskMessage.textContent = '';
    taskMessage.className = 'login-message';
    showView('create');
    renderUserOptions();
    renderGroupOptions();
});

document.getElementById('open-database-btn').addEventListener('click', () => {
    showView('database');
    fetchAndRenderTasks();
});

document.querySelectorAll('[data-back-home]').forEach((btn) => {
    btn.addEventListener('click', () => showView('home'));
});

const logoutBtn = document.getElementById('logout-btn');
if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
        try {
            await fetch('/api/logout', { method: 'POST' });
        } finally {
            window.location.href = '../index.html';
        }
    });
}

const groupInput = document.getElementById('task-group');
const groupOptions = document.getElementById('task-group-options');
const closedFolders = new Set();

function groupNames(tasks) {
    return [...new Set(tasks.map((task) => task.group).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, 'cs'));
}

function markSelectedGroup() {
    const value = groupInput.value.trim().toLocaleLowerCase('cs');
    groupOptions.querySelectorAll('button').forEach((chip) => {
        chip.setAttribute('aria-pressed', String(chip.textContent.toLocaleLowerCase('cs') === value));
    });
}

groupInput.addEventListener('input', markSelectedGroup);

// Tlačítka s už existujícími skupinami; nová vznikne prostým napsáním názvu
async function renderGroupOptions() {
    try {
        const response = await fetch(API_URL);
        if (!response.ok) return;
        const chips = groupNames(await response.json()).map((name) => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'group-chip';
            chip.textContent = name;
            chip.addEventListener('click', () => {
                groupInput.value = chip.getAttribute('aria-pressed') === 'true' ? '' : name;
                markSelectedGroup();
            });
            return chip;
        });
        groupOptions.replaceChildren(...chips);
        markSelectedGroup();
    } catch {
        // Bez nabídky skupin jde název pořád napsat ručně
    }
}

function createFolder(name, tasks, currentUser) {
    const folder = document.createElement('details');
    folder.className = 'task-folder';
    folder.open = !closedFolders.has(name);
    folder.addEventListener('toggle', () => {
        if (folder.open) closedFolders.delete(name);
        else closedFolders.add(name);
    });

    const summary = document.createElement('summary');
    const title = document.createElement('span');
    title.textContent = name || 'Bez skupiny';
    const count = document.createElement('span');
    count.className = 'task-folder-count';
    count.textContent = tasks.length;
    summary.append(title, count);

    const list = document.createElement('div');
    list.className = 'recipe-list';
    list.append(...tasks.map((task) => createTaskCard(task, currentUser)));

    folder.append(summary, list);
    return folder;
}

const userOptions = document.getElementById('task-users');

// Zaškrtávátka uživatelů; autor svůj úkol vidí vždy
async function renderUserOptions() {
    userOptions.textContent = '';
    try {
        const [usersRes, meRes] = await Promise.all([fetch('/api/users'), fetch('/api/me')]);
        if (usersRes.status === 401) {
            window.location.href = '../index.html';
            return;
        }
        if (!usersRes.ok || !meRes.ok) throw new Error();
        const users = await usersRes.json();
        const { username: me } = await meRes.json();

        const options = users.map((username) => {
            const label = document.createElement('label');
            label.className = 'user-option';
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.value = username;
            // defaultChecked, aby form.reset() zase zaškrtl všechny
            checkbox.defaultChecked = true;
            checkbox.disabled = username === me;
            const name = document.createElement('span');
            name.textContent = username === me ? `${username} (ty)` : username;
            label.append(checkbox, name);
            return label;
        });
        userOptions.replaceChildren(...options);
    } catch {
        taskMessage.textContent = 'Nepodařilo se načíst uživatele.';
        taskMessage.className = 'login-message error';
    }
}

function createTaskCard(task, currentUser) {
    const card = document.createElement('article');
    card.className = 'recipe-card';

    const header = document.createElement('div');
    header.className = 'recipe-card-header';

    const title = document.createElement('h3');
    title.textContent = task.title;
    header.appendChild(title);

    card.appendChild(header);

    if (task.description) {
        const desc = document.createElement('p');
        desc.className = 'recipe-steps';
        desc.textContent = task.description;
        card.appendChild(desc);
    }

    const completedBy = Array.isArray(task.completedBy) ? task.completedBy : [];
    const isDone = completedBy.includes(currentUser);

    const status = document.createElement('p');
    status.className = 'login-message ' + (completedBy.length ? 'info' : '');
    status.textContent = completedBy.length
        ? `Splnili: ${completedBy.join(', ')}`
        : 'Zatím nikdo nesplnil.';
    card.appendChild(status);

    // Build visibility info text
    let visibilityText = '';
    if (task.visibility === 'everyone') {
        visibilityText = 'Všichni mohou vidět';
    } else if (task.visibility === 'creator') {
        visibilityText = `Může vidět jen autor`;
    } else if (task.visibility === 'users') {
        visibilityText = `Vidí: ${(task.visibleTo || []).join(', ')}`;
    } else if (task.selectedUser) {
        visibilityText = `Vidí: ${task.selectedUser}`;
    }

    const meta = document.createElement('span');
    meta.className = 'recipe-meta';
    meta.textContent = `Vytvořil: ${task.createdBy || '—'}`;
    if (visibilityText) {
        const visSpan = document.createElement('span');
        visSpan.style.fontSize = '12px';
        visSpan.style.color = '#00eaff';
        visSpan.style.marginLeft = '0.5rem';
        visSpan.textContent = visibilityText;
        meta.appendChild(visSpan);
    }
    card.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'choice-grid';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'choice-card';
    toggleBtn.textContent = isDone ? 'Zrušit splnění' : 'Označit jako splněné';
    toggleBtn.addEventListener('click', async () => {
        try {
            const url = `${API_URL}/${encodeURIComponent(task.id)}/${isDone ? 'uncomplete' : 'complete'}`;
            const response = await fetch(url, { method: 'POST' });
            if (response.status === 401) {
                window.location.href = '../index.html';
                return;
            }
            if (!response.ok) {
                databaseMessage.textContent = `Nepodařilo se aktualizovat úkol (HTTP ${response.status}).`;
                databaseMessage.className = 'login-message error';
                return;
            }
            await fetchAndRenderTasks();
        } catch {
            databaseMessage.textContent = 'Nepodařilo se spojit se serverem.';
            databaseMessage.className = 'login-message error';
        }
    });
    actions.appendChild(toggleBtn);

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'choice-card';
    deleteBtn.textContent = 'Smazat úkol';
    // Only the creator can delete the task
    const canDelete = task.createdBy === currentUser;
    deleteBtn.disabled = !canDelete;
    deleteBtn.addEventListener('click', async () => {
        try {
            const response = await fetch(`${API_URL}/${encodeURIComponent(task.id)}`, {
                method: 'DELETE',
            });
            if (response.status === 401) {
                window.location.href = '../index.html';
                return;
            }
            if (!response.ok) {
                databaseMessage.textContent = `Nepodařilo se smazat úkol (HTTP ${response.status}).`;
                databaseMessage.className = 'login-message error';
                return;
            }
            await fetchAndRenderTasks();
        } catch {
            databaseMessage.textContent = 'Nepodařilo se spojit se serverem.';
            databaseMessage.className = 'login-message error';
        }
    });
    if (!canDelete) {
        deleteBtn.style.opacity = '0.5';
        deleteBtn.style.cursor = 'not-allowed';
    }
    actions.appendChild(deleteBtn);
    card.appendChild(actions);

    return card;
}

async function fetchAndRenderTasks() {
    databaseMessage.textContent = '';
    databaseMessage.className = 'login-message';
    taskList.innerHTML = '';

    try {
        const response = await fetch(API_URL);
        if (response.status === 401) {
            window.location.href = '../index.html';
            return;
        }
        if (!response.ok) {
            databaseMessage.textContent = `Nepodařilo se načíst úkoly (HTTP ${response.status}).`;
            databaseMessage.className = 'login-message error';
            return;
        }
        const tasks = await response.json();
        if (!Array.isArray(tasks) || tasks.length === 0) {
            databaseMessage.textContent = 'V databázi zatím nejsou žádné úkoly.';
            databaseMessage.className = 'login-message info';
            return;
        }

        let currentUser = '';
        try {
            const meRes = await fetch('/api/me');
            if (meRes.ok) {
                const me = await meRes.json();
                currentUser = me.username || '';
            }
        } catch {}

        // Viditelnost filtruje server
        const groups = groupNames(tasks);
        if (groups.length === 0) {
            tasks.forEach((task) => {
                taskList.appendChild(createTaskCard(task, currentUser));
            });
            return;
        }
        // Úkoly bez skupiny jdou až za složky
        [...groups, ''].forEach((name) => {
            const inGroup = tasks.filter((task) => (task.group || '') === name);
            if (inGroup.length) {
                taskList.appendChild(createFolder(name, inGroup, currentUser));
            }
        });
    } catch {
        databaseMessage.textContent = 'Nepodařilo se spojit se serverem.';
        databaseMessage.className = 'login-message error';
    }
}

// Ulož jméno uživatele při přihlášení (pokud není uloženo)
try {
    const m = document.cookie.match(/oweb_session=([^;]+)/);
    if (m && !localStorage.getItem('oweb_username')) {
        // fallback: neznáme jméno, zůstane prázdné; server doplní při akcích
    }
} catch {}

taskForm.addEventListener('submit', async (event) => {
    event.preventDefault();

    const title = document.getElementById('task-title').value.trim();
    const description = document.getElementById('task-description').value.trim();
    const group = groupInput.value.trim();
    const checkboxes = [...userOptions.querySelectorAll('input')];
    const visibleTo = checkboxes.filter((box) => box.checked).map((box) => box.value);
    // Když se seznam uživatelů nenačetl, úkol neukládat jako viditelný všem
    if (checkboxes.length === 0) {
        taskMessage.textContent = 'Nepodařilo se načíst uživatele, otevři formulář znovu.';
        taskMessage.className = 'login-message error';
        return;
    }
    let visibility = 'users';
    if (visibleTo.length === checkboxes.length) visibility = 'everyone';
    else if (checkboxes.every((box) => box.disabled || !box.checked)) visibility = 'creator';

    taskMessage.className = 'login-message';

    if (!title) {
        taskMessage.textContent = 'Vyplň prosím název úkolu.';
        taskMessage.classList.add('error');
        return;
    }

    try {
        const response = await fetch(API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title, description, visibility, visibleTo, group }),
        });
        if (response.status === 401) {
            window.location.href = '../index.html';
            return;
        }
        let data = {};
        try {
            data = await response.json();
        } catch {
        }

        if (!response.ok) {
            taskMessage.textContent = data.error || `Nepodařilo se uložit úkol (HTTP ${response.status}).`;
            taskMessage.classList.add('error');
            return;
        }

        taskForm.reset();
        await renderGroupOptions();
        taskMessage.textContent = `Úkol „${data.title}“ byl uložen na server.`;
        taskMessage.classList.add('success');
    } catch {
        taskMessage.textContent = 'Nepodařilo se spojit se serverem.';
        taskMessage.classList.add('error');
    }
});