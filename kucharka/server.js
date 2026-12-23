const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_FILE = path.join(__dirname, 'recepty.json');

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

function serveStaticFile(reqPath, res) {
    const normalizedPath = reqPath === '/' ? '/index.html' : reqPath;
    let decodedPath;
    try {
        decodedPath = decodeURIComponent(normalizedPath);
    } catch {
        sendJson(res, 400, { error: 'Neplatná URL adresa.' });
        return;
    }

    // Zabraň přímému čtení server.js a souboru mimo kořen projektu
    if (decodedPath === '/kucharka/server.js') {
        sendJson(res, 403, { error: 'Přístup odepřen.' });
        return;
    }

    // Skryté soubory a složky (.git, .idea, .railway) se neposílají
    if (decodedPath.split('/').some((part) => part.startsWith('.'))) {
        sendJson(res, 403, { error: 'Přístup odepřen.' });
        return;
    }

    const filePath = path.resolve(ROOT_DIR, '.' + decodedPath);
    if (!filePath.startsWith(ROOT_DIR + path.sep) && filePath !== ROOT_DIR) {
        sendJson(res, 403, { error: 'Přístup odepřen.' });
        return;
    }

    fs.stat(filePath, (err, stats) => {
        if (err || !stats.isFile()) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Soubor nenalezen.');
            return;
        }

        const ext = path.extname(filePath).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': contentType });
        fs.createReadStream(filePath).pipe(res);
    });
}

const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    const pathname = url.pathname;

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

    // Ostatní GET požadavky: statické soubory webu
    if (req.method === 'GET') {
        serveStaticFile(pathname, res);
        return;
    }

    sendJson(res, 405, { error: 'Metoda není povolena.' });
});

server.listen(PORT, () => {
    console.log(`Server běží na http://localhost:${PORT}`);
    console.log(`Kuchařka je dostupná na http://localhost:${PORT}/kucharka/kucharka.html`);
});
