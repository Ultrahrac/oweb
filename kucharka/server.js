const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = path.resolve(__dirname, '..');
// Na Railway se data ukládají na připojený disk, lokálně do souborů v projektu
const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH;

function dataFile(repoFile) {
    if (!DATA_DIR) {
        return repoFile;
    }
    const target = path.join(DATA_DIR, path.basename(repoFile));
    // Prázdný disk se poprvé naplní obsahem z repozitáře
    if (!fs.existsSync(target) && fs.existsSync(repoFile)) {
        fs.copyFileSync(repoFile, target);
    }
    return target;
}

const DATA_FILE = dataFile(path.join(__dirname, 'recepty.json'));
const TASKS_DATA_FILE = dataFile(path.join(ROOT_DIR, 'ukoly', 'ukoly.json'));
const USERS_FILE = path.join(ROOT_DIR, 'users.json');

const SESSION_COOKIE = 'oweb_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hodin
const LOGIN_WINDOW_MS = 5 * 60 * 1000; // 5 minut
const MAX_FAILED_LOGINS = 10;

// Mapa klíčů sekcí -> cílová stránka a chráněná cesta
const ROUTES = {
    kucharka: {
        page: 'kucharka/kucharka.html',
        prefix: '/kucharka/',
    },
    ukoly: {
        page: 'ukoly/ukoly.html',
        prefix: '/ukoly/',
    },
    ai: {
        page: 'ai/ai.html',
        prefix: '/ai/',
    },
    // Další sekce můžeš přidat například takto:
    // nakup: { page: 'nakup/nakup.html', prefix: '/nakup/' },
    // kalendar: { page: 'kalendar/kalendar.html', prefix: '/kalendar/' },
};

const INSTALLER_FILENAME = 'AetherBrowser-Setup-1.5.exe';
const INSTALLER_FILE = path.join(ROOT_DIR, INSTALLER_FILENAME);

const BLOCKED_FILES = new Set([
    '/users.json',
    '/kucharka/server.js',
    '/kucharka/recepty.json',
    '/ukoly/ukoly.json',
    `/${INSTALLER_FILENAME}`,
]);

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
};

const sessions = new Map();
const loginAttempts = new Map();

function loadUsers() {
    if (process.env.USERS_JSON) {
        const parsed = JSON.parse(process.env.USERS_JSON);
        return Array.isArray(parsed) ? parsed : [];
    }
    if (!fs.existsSync(USERS_FILE)) {
        return [];
    }
    const raw = fs.readFileSync(USERS_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
}

function verifyPassword(password, storedHash) {
    if (typeof password !== 'string' || typeof storedHash !== 'string') {
        return false;
    }
    const parts = storedHash.split(':');
    if (parts.length !== 2) {
        return false;
    }
    const [salt, keyHex] = parts;
    const expected = Buffer.from(keyHex, 'hex');
    const derived = crypto.scryptSync(password, salt, expected.length);
    if (expected.length !== derived.length) {
        return false;
    }
    return crypto.timingSafeEqual(expected, derived);
}

function userHasAccess(user, routeKey) {
    if (!user || !Array.isArray(user.allowedKeys)) {
        return false;
    }
    return user.allowedKeys.includes('*') || user.allowedKeys.includes(routeKey);
}

function getAvailableSections(allowedKeys) {
    if (!Array.isArray(allowedKeys)) {
        return [];
    }
    return Object.entries(ROUTES)
        .filter(([key]) => allowedKeys.includes('*') || allowedKeys.includes(key))
        .map(([key, cfg]) => ({
            key,
            name: key.charAt(0).toUpperCase() + key.slice(1),
            page: cfg.page,
        }));
}

function parseCookies(cookieHeader) {
    const cookies = {};
    if (!cookieHeader) {
        return cookies;
    }
    for (const part of cookieHeader.split(';')) {
        const idx = part.indexOf('=');
        if (idx === -1) continue;
        const name = part.slice(0, idx).trim();
        const value = part.slice(idx + 1).trim();
        cookies[name] = decodeURIComponent(value);
    }
    return cookies;
}

function getSession(req) {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE];
    if (!token) {
        return null;
    }
    const session = sessions.get(token);
    if (!session) {
        return null;
    }
    if (Date.now() > session.expiresAt) {
        sessions.delete(token);
        return null;
    }
    return { token, ...session };
}

function isHttpsRequest(req) {
    const proto = req.headers['x-forwarded-proto'];
    if (typeof proto === 'string') {
        return proto.split(',')[0].trim() === 'https';
    }
    return Boolean(req.socket && req.socket.encrypted);
}

function setSessionCookie(req, res, token) {
    const attrs = [
        `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
        'Path=/',
        'HttpOnly',
        'SameSite=Lax',
        `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
    ];
    if (isHttpsRequest(req)) {
        attrs.push('Secure');
    }
    res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req, res) {
    const attrs = [
        `${SESSION_COOKIE}=`,
        'Path=/',
        'HttpOnly',
        'SameSite=Lax',
        'Max-Age=0',
    ];
    if (isHttpsRequest(req)) {
        attrs.push('Secure');
    }
    res.setHeader('Set-Cookie', attrs.join('; '));
}

function createSession(req, res, user) {
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, {
        username: user.username,
        allowedKeys: user.allowedKeys,
        expiresAt: Date.now() + SESSION_TTL_MS,
    });
    setSessionCookie(req, res, token);
    return token;
}

function getClientIp(req) {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.length > 0) {
        return forwarded.split(',')[0].trim();
    }
    return req.socket?.remoteAddress || 'unknown';
}

function isRateLimited(ip) {
    const entry = loginAttempts.get(ip);
    if (!entry) return false;
    if (Date.now() > entry.resetAt) {
        loginAttempts.delete(ip);
        return false;
    }
    return entry.count >= MAX_FAILED_LOGINS;
}

function recordFailedLogin(ip) {
    const now = Date.now();
    const entry = loginAttempts.get(ip);
    if (!entry || now > entry.resetAt) {
        loginAttempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
        return;
    }
    entry.count += 1;
}

function readRecipes() {
    if (!fs.existsSync(DATA_FILE)) {
        fs.writeFileSync(DATA_FILE, '[]\n', 'utf-8');
        return [];
    }
    const raw = fs.readFileSync(DATA_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
}

function writeRecipes(recipes) {
    fs.writeFileSync(DATA_FILE, JSON.stringify(recipes, null, 2) + '\n', 'utf-8');
}

function readTasks() {
    if (!fs.existsSync(TASKS_DATA_FILE)) {
        fs.writeFileSync(TASKS_DATA_FILE, '[]\n', 'utf-8');
        return [];
    }
    const raw = fs.readFileSync(TASKS_DATA_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
}

function writeTasks(tasks) {
    fs.writeFileSync(TASKS_DATA_FILE, JSON.stringify(tasks, null, 2) + '\n', 'utf-8');
}

function canSeeTask(task, username) {
    if (task.createdBy === username) return true;
    if (task.visibility === 'creator') return false;
    if (task.visibility === 'users') {
        return Array.isArray(task.visibleTo) && task.visibleTo.includes(username);
    }
    return true;
}

function taskUsernames() {
    return loadUsers()
        .filter((user) => userHasAccess(user, 'ukoly'))
        .map((user) => user.username);
}

function sendJson(res, statusCode, payload) {
    const body = JSON.stringify(payload);
    res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
    });
    res.end(body);
}

function parseJsonBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;

        req.on('data', (chunk) => {
            size += chunk.length;
            if (size > 1024 * 1024) {
                reject(new Error('PAYLOAD_TOO_LARGE'));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });

        req.on('end', () => {
            try {
                const text = Buffer.concat(chunks).toString('utf-8');
                resolve(text ? JSON.parse(text) : {});
            } catch {
                reject(new Error('INVALID_JSON'));
            }
        });

        req.on('error', reject);
    });
}

function getProtectedRouteKey(decodedPath) {
    for (const [key, cfg] of Object.entries(ROUTES)) {
        if (decodedPath.startsWith(cfg.prefix)) {
            return key;
        }
    }
    return null;
}

function serveStaticFile(req, reqPath, res) {
    const normalizedPath = reqPath === '/' ? '/index.html' : reqPath;
    let decodedPath;
    try {
        decodedPath = decodeURIComponent(normalizedPath);
    } catch {
        sendJson(res, 400, { error: 'Neplatná URL adresa.' });
        return;
    }

    if (decodedPath.includes('\0')) {
        sendJson(res, 400, { error: 'Neplatná URL adresa.' });
        return;
    }

    // Normalizuj cestu dříve, než se kontrolují blokované a chráněné soubory
    const sanitized = decodedPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const filePath = path.resolve(ROOT_DIR, sanitized);
    if (!filePath.startsWith(ROOT_DIR + path.sep) && filePath !== ROOT_DIR) {
        sendJson(res, 403, { error: 'Přístup odepřen.' });
        return;
    }

    const relPath = '/' + path.relative(ROOT_DIR, filePath).replace(/\\/g, '/');

    // Zabraň přímému čtení serverových a datových souborů
    if (BLOCKED_FILES.has(relPath)) {
        sendJson(res, 403, { error: 'Přístup odepřen.' });
        return;
    }

    // Skryté soubory a složky (.git, .idea, .railway) se neposílají
    if (relPath.split('/').some((part) => part.startsWith('.'))) {
        sendJson(res, 403, { error: 'Přístup odepřen.' });
        return;
    }

    // Chráněné sekce vyžadují platnou session s oprávněním pro daný klíč
    const routeKey = getProtectedRouteKey(relPath);
    if (routeKey) {
        const session = getSession(req);
        if (!session || !userHasAccess(session, routeKey)) {
            if (relPath.endsWith('.html')) {
                res.writeHead(302, { Location: '/index.html' });
                res.end();
                return;
            }
            sendJson(res, 401, { error: 'Nejsi přihlášený.' });
            return;
        }
    }

    fs.stat(filePath, (err, stats) => {
        if (err || !stats.isFile()) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Soubor nenalezen.');
            return;
        }

        const ext = path.extname(filePath).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';
        const headers = {
            'Content-Type': contentType,
            'Cache-Control': routeKey ? 'no-store' : 'public, max-age=60',
            'X-Content-Type-Options': 'nosniff',
            'X-Frame-Options': 'DENY',
            'Referrer-Policy': 'same-origin',
        };
        if (ext === '.exe') {
            headers['Content-Disposition'] = `attachment; filename="${path.basename(filePath)}"`;
        }
        res.writeHead(200, headers);
        fs.createReadStream(filePath).pipe(res);
    });
}

const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    const pathname = url.pathname;

    // POST /api/login - ověření jména a hesla, vrátí dostupné sekce
    if (req.method === 'POST' && pathname === '/api/login') {
        const ip = getClientIp(req);
        if (isRateLimited(ip)) {
            sendJson(res, 429, { error: 'Příliš mnoho pokusů. Zkus to prosím za pár minut.' });
            return;
        }

        try {
            const body = await parseJsonBody(req);
            const username = typeof body.username === 'string' ? body.username.trim() : '';
            const password = typeof body.password === 'string' ? body.password : '';

            if (!username || !password) {
                sendJson(res, 400, { error: 'Vyplň prosím jméno i heslo.' });
                return;
            }

            const users = loadUsers();
            const matchedUser = users.find(
                (user) =>
                    user.username === username &&
                    verifyPassword(password, user.passwordHash)
            );

            if (!matchedUser) {
                recordFailedLogin(ip);
                sendJson(res, 401, { error: 'Neplatné jméno nebo heslo.' });
                return;
            }

            // Vytvoř session a vrať dostupné sekce
            loginAttempts.delete(ip);
            createSession(req, res, matchedUser);

            // Sestav seznam dostupných sekcí z ROUTES
            const availableSections = getAvailableSections(matchedUser.allowedKeys);

            sendJson(res, 200, { ok: true, sections: availableSections, username: matchedUser.username });
        } catch (error) {
            if (error.message === 'INVALID_JSON') {
                sendJson(res, 400, { error: 'Neplatný JSON.' });
                return;
            }
            if (error.message === 'PAYLOAD_TOO_LARGE') {
                sendJson(res, 413, { error: 'Požadavek je příliš velký.' });
                return;
            }
            console.error('Chyba při přihlášení:', error);
            sendJson(res, 500, { error: 'Chyba serveru při přihlášení.' });
        }
        return;
    }

    // POST /api/logout - odhlášení a smazání session
    if (req.method === 'POST' && pathname === '/api/logout') {
        const session = getSession(req);
        if (session) {
            sessions.delete(session.token);
        }
        clearSessionCookie(req, res);
        sendJson(res, 200, { ok: true });
        return;
    }

    // POST /api/download - příprava odkazu na stažení installeru pro přihlášené uživatele
    if (req.method === 'POST' && pathname === '/api/download') {
        try {
            let session = getSession(req);
            if (!session) {
                const body = await parseJsonBody(req);
                const username = typeof body.username === 'string' ? body.username.trim() : '';
                const password = typeof body.password === 'string' ? body.password : '';

                if (!username || !password) {
                    sendJson(res, 401, { error: 'Pro přístup k installeru se nejdřív přihlas.' });
                    return;
                }

                const ip = getClientIp(req);
                if (isRateLimited(ip)) {
                    sendJson(res, 429, { error: 'Příliš mnoho pokusů. Zkus to prosím za pár minut.' });
                    return;
                }

                const users = loadUsers();
                const matchedUser = users.find(
                    (user) =>
                        user.username === username &&
                        verifyPassword(password, user.passwordHash)
                );

                if (!matchedUser) {
                    recordFailedLogin(ip);
                    sendJson(res, 401, { error: 'Neplatné jméno nebo heslo.' });
                    return;
                }

                loginAttempts.delete(ip);
                createSession(req, res, matchedUser);
                session = { username: matchedUser.username, allowedKeys: matchedUser.allowedKeys };
            }

            if (!fs.existsSync(INSTALLER_FILE)) {
                sendJson(res, 404, { error: 'Instalační soubor nebyl nalezen.' });
                return;
            }

            sendJson(res, 200, {
                fileUrl: '/api/download/file',
                filename: INSTALLER_FILENAME,
                instructions: 'Klikni na tlačítko níže pro stažení installeru.',
            });
        } catch (error) {
            if (error.message === 'INVALID_JSON') {
                sendJson(res, 400, { error: 'Neplatný JSON.' });
                return;
            }
            if (error.message === 'PAYLOAD_TOO_LARGE') {
                sendJson(res, 413, { error: 'Požadavek je příliš velký.' });
                return;
            }
            console.error('Chyba při generování downloadu:', error);
            sendJson(res, 500, { error: 'Nepodařilo se vygenerovat odkaz na stažení.' });
        }
        return;
    }

    // GET /api/download/file - bezpečné stažení installeru přes session cookie
    if (req.method === 'GET' && pathname === '/api/download/file') {
        const session = getSession(req);
        if (!session) {
            sendJson(res, 401, { error: 'Pro stažení installeru se nejdřív přihlas.' });
            return;
        }
        fs.stat(INSTALLER_FILE, (err, stats) => {
            if (err || !stats.isFile()) {
                sendJson(res, 404, { error: 'Instalační soubor nebyl nalezen.' });
                return;
            }
            res.writeHead(200, {
                'Content-Type': 'application/octet-stream',
                'Content-Disposition': `attachment; filename="${INSTALLER_FILENAME}"`,
                'Content-Length': stats.size,
                'Cache-Control': 'no-store',
                'X-Content-Type-Options': 'nosniff',
                'X-Frame-Options': 'DENY',
                'Referrer-Policy': 'same-origin',
            });
            fs.createReadStream(INSTALLER_FILE).pipe(res);
        });
        return;
    }

    // Ochrana API kuchařky
    if (pathname === '/api/recipes' || pathname.startsWith('/api/recipes/')) {
        const session = getSession(req);
        if (!session || !userHasAccess(session, 'kucharka')) {
            sendJson(res, 401, { error: 'Pro přístup do kuchařky se nejdřív přihlas.' });
            return;
        }
    }

    // GET /api/recipes - seznam receptů
    if (req.method === 'GET' && pathname === '/api/recipes') {
        try {
            const recipes = readRecipes();
            sendJson(res, 200, recipes);
        } catch (error) {
            console.error('Chyba při čtení receptů:', error);
            sendJson(res, 500, { error: 'Nepodařilo se načíst recepty.' });
        }
        return;
    }

    // POST /api/recipes - přidání nového receptu
    if (req.method === 'POST' && pathname === '/api/recipes') {
        try {
            const body = await parseJsonBody(req);
            const title = typeof body.title === 'string' ? body.title.trim() : '';
            const time = typeof body.time === 'string' ? body.time.trim() : '';
            const servings = typeof body.servings === 'string' ? body.servings.trim() : '';
            const steps = typeof body.steps === 'string' ? body.steps.trim() : '';
            const ingredients = Array.isArray(body.ingredients)
                ? body.ingredients
                    .map((item) => (typeof item === 'string' ? item.trim() : ''))
                    .filter(Boolean)
                : [];

            if (!title || ingredients.length === 0 || !steps) {
                sendJson(res, 400, { error: 'Vyplň prosím název, aspoň jednu surovinu a postup.' });
                return;
            }

            const newRecipe = {
                id: crypto.randomUUID(),
                title,
                time,
                servings,
                ingredients,
                steps,
            };

            const recipes = readRecipes();
            recipes.push(newRecipe);
            writeRecipes(recipes);
            sendJson(res, 201, newRecipe);
        } catch (error) {
            if (error.message === 'INVALID_JSON') {
                sendJson(res, 400, { error: 'Neplatný JSON.' });
                return;
            }
            if (error.message === 'PAYLOAD_TOO_LARGE') {
                sendJson(res, 413, { error: 'Recept je příliš velký.' });
                return;
            }
            console.error('Chyba při ukládání receptu:', error);
            sendJson(res, 500, { error: 'Nepodařilo se uložit recept.' });
        }
        return;
    }

    // DELETE /api/recipes/:id - smazání receptu
    if (req.method === 'DELETE' && pathname.startsWith('/api/recipes/')) {
        try {
            const id = decodeURIComponent(pathname.slice('/api/recipes/'.length));
            if (!id) {
                sendJson(res, 400, { error: 'Chybí ID receptu.' });
                return;
            }

            const recipes = readRecipes();
            const updated = recipes.filter((recipe) => recipe.id !== id);

            if (updated.length === recipes.length) {
                sendJson(res, 404, { error: 'Recept nenalezen.' });
                return;
            }

            writeRecipes(updated);
            sendJson(res, 200, { ok: true, id });
        } catch (error) {
            console.error('Chyba při mazání receptu:', error);
            sendJson(res, 500, { error: 'Nepodařilo se smazat recept.' });
        }
        return;
    }

    // Ochrana API úkolů
    if (pathname === '/api/tasks' || pathname.startsWith('/api/tasks/')) {
        const session = getSession(req);
        if (!session || !userHasAccess(session, 'ukoly')) {
            sendJson(res, 401, { error: 'Pro přístup k úkolům se nejdřív přihlas.' });
            return;
        }
    }

    // GET /api/users - uživatelé s přístupem k úkolům (jen jména)
    if (req.method === 'GET' && pathname === '/api/users') {
        const session = getSession(req);
        if (!session || !userHasAccess(session, 'ukoly')) {
            sendJson(res, 401, { error: 'Pro přístup k úkolům se nejdřív přihlas.' });
            return;
        }
        try {
            sendJson(res, 200, taskUsernames());
        } catch (error) {
            console.error('Chyba při čtení uživatelů:', error);
            sendJson(res, 500, { error: 'Nepodařilo se načíst uživatele.' });
        }
        return;
    }

    // GET /api/tasks - seznam úkolů
    if (req.method === 'GET' && pathname === '/api/tasks') {
        try {
            const { username } = getSession(req);
            // Úkoly se posílají jen těm, kdo je smí vidět
            const tasks = readTasks().filter((task) => canSeeTask(task, username));
            sendJson(res, 200, tasks);
        } catch (error) {
            console.error('Chyba při čtení úkolů:', error);
            sendJson(res, 500, { error: 'Nepodařilo se načíst úkoly.' });
        }
        return;
    }

    // POST /api/tasks - vytvoření nového úkolu
    if (req.method === 'POST' && pathname === '/api/tasks') {
        try {
            const body = await parseJsonBody(req);
            const title = typeof body.title === 'string' ? body.title.trim() : '';
            const description = typeof body.description === 'string' ? body.description.trim() : '';
            if (!title) {
                sendJson(res, 400, { error: 'Vyplň prosím název úkolu.' });
                return;
            }
            const session = getSession(req);
            const visibility = ['creator', 'users'].includes(body.visibility)
                ? body.visibility
                : 'everyone';
            // Autor svůj úkol vidí vždy, ostatní jména musí existovat
            let visibleTo;
            if (visibility === 'users') {
                const requested = Array.isArray(body.visibleTo) ? body.visibleTo : [];
                visibleTo = taskUsernames().filter(
                    (name) => name === session.username || requested.includes(name)
                );
            }
            const newTask = {
                id: crypto.randomUUID(),
                title,
                description,
                createdBy: session.username,
                createdAt: Date.now(),
                completedBy: [],
                visibility,
                visibleTo,
            };
            const tasks = readTasks();
            tasks.push(newTask);
            writeTasks(tasks);
            sendJson(res, 201, newTask);
        } catch (error) {
            if (error.message === 'INVALID_JSON') {
                sendJson(res, 400, { error: 'Neplatný JSON.' });
                return;
            }
            if (error.message === 'PAYLOAD_TOO_LARGE') {
                sendJson(res, 413, { error: 'Úkol je příliš velký.' });
                return;
            }
            console.error('Chyba při ukládání úkolu:', error);
            sendJson(res, 500, { error: 'Nepodařilo se uložit úkol.' });
        }
        return;
    }

    // POST /api/tasks/:id/complete - označení úkolu jako splněného
    if (req.method === 'POST' && pathname.match(/^\/api\/tasks\/[^/]+\/complete$/)) {
        try {
            const id = decodeURIComponent(pathname.split('/')[3]);
            const session = getSession(req);
            const tasks = readTasks();
            const task = tasks.find((t) => t.id === id);
            if (!task || !canSeeTask(task, session.username)) {
                sendJson(res, 404, { error: 'Úkol nenalezen.' });
                return;
            }
            if (!Array.isArray(task.completedBy)) task.completedBy = [];
            if (!task.completedBy.includes(session.username)) {
                task.completedBy.push(session.username);
            }
            writeTasks(tasks);
            sendJson(res, 200, task);
        } catch (error) {
            console.error('Chyba při označování úkolu:', error);
            sendJson(res, 500, { error: 'Nepodařilo se označit úkol.' });
        }
        return;
    }

    // POST /api/tasks/:id/uncomplete - zrušení označení
    if (req.method === 'POST' && pathname.match(/^\/api\/tasks\/[^/]+\/uncomplete$/)) {
        try {
            const id = decodeURIComponent(pathname.split('/')[3]);
            const session = getSession(req);
            const tasks = readTasks();
            const task = tasks.find((t) => t.id === id);
            if (!task || !canSeeTask(task, session.username)) {
                sendJson(res, 404, { error: 'Úkol nenalezen.' });
                return;
            }
            if (!Array.isArray(task.completedBy)) task.completedBy = [];
            task.completedBy = task.completedBy.filter((u) => u !== session.username);
            writeTasks(tasks);
            sendJson(res, 200, task);
        } catch (error) {
            console.error('Chyba při rušení označení úkolu:', error);
            sendJson(res, 500, { error: 'Nepodařilo se zrušit označení.' });
        }
        return;
    }

    // DELETE /api/tasks/:id - smazání úkolu
    if (req.method === 'DELETE' && pathname.startsWith('/api/tasks/')) {
        try {
            const id = decodeURIComponent(pathname.slice('/api/tasks/'.length));
            if (!id) {
                sendJson(res, 400, { error: 'Chybí ID úkolu.' });
                return;
            }
            const session = getSession(req);
            const tasks = readTasks();
            const task = tasks.find((t) => t.id === id);
            if (!task) {
                sendJson(res, 404, { error: 'Úkol nenalezen.' });
                return;
            }
            // Only the creator can delete the task
            if (task.createdBy !== session.username) {
                sendJson(res, 403, { error: 'Smazat úkol může jen jeho autor.' });
                return;
            }
            const updated = tasks.filter((task) => task.id !== id);
            if (updated.length === tasks.length) {
                sendJson(res, 404, { error: 'Úkol nenalezen.' });
                return;
            }
            writeTasks(updated);
            sendJson(res, 200, { ok: true, id });
        } catch (error) {
            console.error('Chyba při mazání úkolu:', error);
            sendJson(res, 500, { error: 'Nepodařilo se smazat úkol.' });
        }
        return;
    }

    // POST /api/ai - AI chat endpoint
    if (req.method === 'POST' && pathname === '/api/ai') {
        const session = getSession(req);
        if (!session || !userHasAccess(session, 'ai')) {
            sendJson(res, 401, { error: 'Pro přístup k AI chatu se nejdřív přihlas.' });
            return;
        }
        try {
            const body = await parseJsonBody(req);
            const messages = Array.isArray(body.messages) ? body.messages : [];
            const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
            const model = typeof body.model === 'string' ? body.model : 'claude-sonnet-4-5';

            if (!messages.length) {
                sendJson(res, 400, { error: 'Chybí zprávy.' });
                return;
            }
            if (!apiKey) {
                sendJson(res, 400, { error: 'Chybí API klíč.' });
                return;
            }

            // Proxy request to Anthropic API
            const anthropicResponse = await fetch('https://api.anthropic.com/v1/messages', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-api-key': apiKey,
                    'anthropic-version': '2023-06-01',
                },
                body: JSON.stringify({
                    model,
                    max_tokens: 4096,
                    messages: messages.map(m => ({ role: m.role, content: m.content })),
                }),
            });

            const data = await anthropicResponse.json();

            if (!anthropicResponse.ok) {
                console.error('Anthropic API error:', data);
                sendJson(res, 502, { error: data.error?.message || 'Chyba AI služby.' });
                return;
            }

            const reply = data.content?.[0]?.text || 'Bez odpovědi.';
            sendJson(res, 200, { message: reply });
        } catch (error) {
            if (error.message === 'INVALID_JSON') {
                sendJson(res, 400, { error: 'Neplatný JSON.' });
                return;
            }
            if (error.message === 'PAYLOAD_TOO_LARGE') {
                sendJson(res, 413, { error: 'Požadavek je příliš velký.' });
                return;
            }
            console.error('Chyba při AI chatu:', error);
            sendJson(res, 500, { error: 'Nepodařilo se zpracovat AI požadavek.' });
        }
        return;
    }

    // GET /api/me - informace o přihlášeném uživateli
    if (req.method === 'GET' && pathname === '/api/me') {
        const session = getSession(req);
        if (!session) {
            sendJson(res, 401, { error: 'Nejsi přihlášený.' });
            return;
        }
        sendJson(res, 200, {
            username: session.username,
            allowedKeys: session.allowedKeys,
            sections: getAvailableSections(session.allowedKeys),
        });
        return;
    }

    // Ostatní GET požadavky: statické soubory webu
    if (req.method === 'GET') {
        serveStaticFile(req, pathname, res);
        return;
    }

    sendJson(res, 405, { error: 'Metoda není povolena.' });
});

server.listen(PORT, () => {
    console.log(`Server běží na http://localhost:${PORT}`);
});
