// Seznam povolených účtů — hodnoty si uprav podle sebe
// (Kdokoliv na webu ale může soubor index.js zobrazit v prohlížeči, takže nepoužívej citlivá hesla.)
const USERS = [
    {
        key: 'kucharka',
        username: 'Marta',
        password: 'Slunicko',
    },
];

const loginForm = document.getElementById('login-form');
const loginMessage = document.getElementById('login-message');

if (loginForm && loginMessage) {
    loginForm.addEventListener('submit', (event) => {
        event.preventDefault();

        const key = document.getElementById('login-key').value.trim();
        const username = document.getElementById('login-username').value.trim();
        const password = document.getElementById('login-password').value;

        loginMessage.className = 'login-message';

        if (!key || !username || !password) {
            loginMessage.textContent = 'Vyplň prosím klíč, jméno i heslo.';
            loginMessage.classList.add('error');
            return;
        }

        const matchedUser = USERS.find(
            (user) =>
                user.key === key &&
                user.username === username &&
                user.password === password
        );

        if (matchedUser) {
            window.location.href = 'kucharka/kucharka.html';
        } else {
            loginMessage.textContent = 'Neplatný klíč, jméno nebo heslo.';
            loginMessage.classList.add('error');
        }
    });
}
