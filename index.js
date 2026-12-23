const loginForm = document.getElementById('login-form');
const loginMessage = document.getElementById('login-message');
const sectionPicker = document.getElementById('section-picker');
const sectionList = document.getElementById('section-list');
const sectionPickerTitle = document.getElementById('section-picker-title');
const sectionLogoutBtn = document.getElementById('section-logout-btn');

if (loginForm && loginMessage) {
    // Na startu zkusíme zjistit, zda uživatel má aktivní session
    checkExistingSession();

    loginForm.addEventListener('submit', async (event) => {
        event.preventDefault();

        const username = document.getElementById('login-username').value.trim();
        const password = document.getElementById('login-password').value;

        loginMessage.className = 'login-message';

        if (!username || !password) {
            loginMessage.textContent = 'Vyplň prosím jméno a heslo.';
            loginMessage.classList.add('error');
            return;
        }

        try {
            const response = await fetch('/api/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username, password }),
            });

            let data = {};
            try {
                data = await response.json();
            } catch {
                // Prázdná nebo ne-JSON odpověď (např. statický hosting)
            }

            if (!response.ok) {
                loginMessage.textContent =
                    data.error || `Chyba přihlášení (HTTP ${response.status}).`;
                loginMessage.classList.add('error');
                return;
            }

            // Zobrazíme seznam dostupných sekce
            showSectionPicker(data.sections || [], data.username || '');
        } catch {
            loginMessage.textContent =
                'Nepodařilo se spojit se serverem. Zkontroluj, že web běží přes Railway (nebo lokálně přes npm start).';
            loginMessage.classList.add('error');
        }
    });
}

async function checkExistingSession() {
    try {
        const response = await fetch('/api/me');
        if (response.ok) {
            const data = await response.json();
            if (data.username && data.allowedKeys) {
                // Sestavíme sekce z allowedKeys
                const sections = data.allowedKeys
                    .filter(key => key === 'kucharka' || key === 'ukoly')
                    .map(key => ({
                        key,
                        name: key.charAt(0).toUpperCase() + key.slice(1),
                        page: `${key}/${key}.html`
                    }));
                if (sections.length > 0) {
                    showSectionPicker(sections, data.username);
                    return;
                }
            }
        }
    } catch {}
    // Žádná validní session, zobrazíme formulář
    loginForm.hidden = false;
    sectionPicker.hidden = true;
}

function showSectionPicker(sections, username) {
    // Skryjeme formulář a zobrazíme pickr
    loginForm.hidden = true;
    sectionList.innerHTML = '';
    sectionPickerTitle.textContent = `Přihlášeno jako ${username || '—'} - vyber sekci:`;
    sectionPicker.hidden = false;

    sections.forEach((section) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'choice-card';
        btn.innerHTML = `<span class="choice-title">${section.name}</span>
            <span class="choice-desc">${section.page}</span>`;
        btn.addEventListener('click', () => {
            window.location.href = section.page;
        });
        sectionList.appendChild(btn);
    });
}

if (sectionLogoutBtn) {
    sectionLogoutBtn.addEventListener('click', async () => {
        try {
            await fetch('/api/logout', { method: 'POST' });
        } finally {
            window.location.href = '../index.html';
        }
    });
}
