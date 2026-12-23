const loginForm = document.getElementById('login-form');
const loginMessage = document.getElementById('login-message');

if (loginForm && loginMessage) {
    loginForm.addEventListener('submit', async (event) => {
        event.preventDefault();

        const key = document.getElementById('login-key').value.trim().toLowerCase();
        const username = document.getElementById('login-username').value.trim();
        const password = document.getElementById('login-password').value;

        loginMessage.className = 'login-message';

        if (!key || !username || !password) {
            loginMessage.textContent = 'Vyplň prosím klíč, jméno i heslo.';
            loginMessage.classList.add('error');
            return;
        }

        try {
            const response = await fetch('/api/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ key, username, password }),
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

            window.location.href = data.redirect;
        } catch {
            loginMessage.textContent =
                'Nepodařilo se spojit se serverem. Zkontroluj, že web běží přes Railway (nebo lokálně přes npm start).';
            loginMessage.classList.add('error');
        }
    });
}
