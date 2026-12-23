const API_URL = '/api/recipes';
const viewHome = document.getElementById('view-home');
const viewCreate = document.getElementById('view-create');
const viewDatabase = document.getElementById('view-database');
const recipeForm = document.getElementById('recipe-form');
const recipeList = document.getElementById('recipe-list');
const recipeMessage = document.getElementById('recipe-message');
const databaseMessage = document.getElementById('database-message');

function showView(target) {
    viewHome.hidden = target !== 'home';
    viewCreate.hidden = target !== 'create';
    viewDatabase.hidden = target !== 'database';
}

document.getElementById('open-create-btn').addEventListener('click', () => {
    recipeMessage.textContent = '';
    recipeMessage.className = 'login-message';
    showView('create');
});

document.getElementById('open-database-btn').addEventListener('click', () => {
    showView('database');
    fetchAndRenderRecipes();
});

document.querySelectorAll('[data-back-home]').forEach((btn) => {
    btn.addEventListener('click', () => showView('home'));
});

const backBtn = document.getElementById('back-btn');
if (backBtn) {
    backBtn.addEventListener('click', () => {
        window.location.href = '../index.html';
    });
}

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

function createRecipeCard(recipe) {
    const card = document.createElement('article');
    card.className = 'recipe-card';

    const header = document.createElement('div');
    header.className = 'recipe-card-header';

    const title = document.createElement('h3');
    title.textContent = recipe.title;
    header.appendChild(title);

    const metaParts = [recipe.time, recipe.servings].filter(Boolean);
    if (metaParts.length > 0) {
        const meta = document.createElement('span');
        meta.className = 'recipe-meta';
        meta.textContent = metaParts.join(' • ');
        header.appendChild(meta);
    }
    card.appendChild(header);

    const ingHeading = document.createElement('h4');
    ingHeading.textContent = 'Suroviny';
    card.appendChild(ingHeading);

    const ul = document.createElement('ul');
    (recipe.ingredients || []).forEach((item) => {
        const li = document.createElement('li');
        li.textContent = item;
        ul.appendChild(li);
    });
    card.appendChild(ul);

    const stepsHeading = document.createElement('h4');
    stepsHeading.textContent = 'Postup';
    card.appendChild(stepsHeading);

    const steps = document.createElement('p');
    steps.className = 'recipe-steps';
    steps.textContent = recipe.steps;
    card.appendChild(steps);

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'recipe-delete-btn';
    deleteBtn.textContent = 'Smazat recept';
    deleteBtn.addEventListener('click', async () => {
        try {
            const response = await fetch(`${API_URL}/${encodeURIComponent(recipe.id)}`, {
                method: 'DELETE',
            });
            if (response.status === 401) {
                window.location.href = '../index.html';
                return;
            }
            if (!response.ok) {
                databaseMessage.textContent = `Nepodařilo se smazat recept (HTTP ${response.status}).`;
                databaseMessage.className = 'login-message error';
                return;
            }
            await fetchAndRenderRecipes();
        } catch {
            databaseMessage.textContent = 'Nepodařilo se spojit se serverem.';
            databaseMessage.className = 'login-message error';
        }
    });
    card.appendChild(deleteBtn);

    return card;
}

async function fetchAndRenderRecipes() {
    databaseMessage.textContent = '';
    databaseMessage.className = 'login-message';
    recipeList.innerHTML = '';

    try {
        const response = await fetch(API_URL);
        if (response.status === 401) {
            window.location.href = '../index.html';
            return;
        }
        if (!response.ok) {
            databaseMessage.textContent = `Nepodařilo se načíst recepty (HTTP ${response.status}).`;
            databaseMessage.className = 'login-message error';
            return;
        }
        const recipes = await response.json();

        if (!Array.isArray(recipes) || recipes.length === 0) {
            databaseMessage.textContent = 'V databázi zatím nejsou žádné recepty.';
            databaseMessage.className = 'login-message info';
            return;
        }

        recipes.forEach((recipe) => {
            recipeList.appendChild(createRecipeCard(recipe));
        });
    } catch {
        databaseMessage.textContent = 'Nepodařilo se spojit se serverem.';
        databaseMessage.className = 'login-message error';
    }
}

recipeForm.addEventListener('submit', async (event) => {
    event.preventDefault();

    const title = document.getElementById('recipe-title').value.trim();
    const time = document.getElementById('recipe-time').value.trim();
    const servings = document.getElementById('recipe-servings').value.trim();
    const ingredients = document.getElementById('recipe-ingredients').value
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
    const steps = document.getElementById('recipe-steps').value.trim();

    recipeMessage.className = 'login-message';

    if (!title || ingredients.length === 0 || !steps) {
        recipeMessage.textContent = 'Vyplň prosím název, aspoň jednu surovinu a postup.';
        recipeMessage.classList.add('error');
        return;
    }

    try {
        const response = await fetch(API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title, time, servings, ingredients, steps }),
        });
        if (response.status === 401) {
            window.location.href = '../index.html';
            return;
        }
        let data = {};
        try {
            data = await response.json();
        } catch {
            // Ne-JSON odpověď
        }

        if (!response.ok) {
            recipeMessage.textContent = data.error || `Nepodařilo se uložit recept (HTTP ${response.status}).`;
            recipeMessage.classList.add('error');
            return;
        }

        recipeForm.reset();
        recipeMessage.textContent = `Recept „${data.title}“ byl uložen na server.`;
        recipeMessage.classList.add('success');
    } catch {
        recipeMessage.textContent = 'Nepodařilo se spojit se serverem.';
        recipeMessage.classList.add('error');
    }
});
