const API_URL = '/api/ai';

const chatMessages = document.getElementById('chat-messages');
const chatForm = document.getElementById('chat-form');
const userInput = document.getElementById('user-input');
const apiKeyInput = document.getElementById('api-key');
const modelSelect = document.getElementById('model-select');
const sendBtn = document.getElementById('send-btn');
const clearBtn = document.getElementById('clear-btn');
const chatMessage = document.getElementById('chat-message');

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

let conversationHistory = [];

function addMessage(role, content) {
    const messageDiv = document.createElement('div');
    messageDiv.className = `chat-message ${role}`;
    messageDiv.innerHTML = `<div class="message-content">${escapeHtml(content)}</div>`;
    chatMessages.appendChild(messageDiv);
    chatMessages.scrollTop = chatMessages.scrollHeight;
    return messageDiv;
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function showMessage(text, type = 'info') {
    chatMessage.textContent = text;
    chatMessage.className = `login-message ${type}`;
}

async function sendMessage() {
    const message = userInput.value.trim();
    const apiKey = apiKeyInput.value.trim();
    const model = modelSelect.value;

    if (!message) {
        showMessage('Napiš zprávu.', 'error');
        return;
    }

    if (!apiKey) {
        showMessage('Zadej API klíč.', 'error');
        return;
    }

    userInput.value = '';
    sendBtn.disabled = true;
    sendBtn.textContent = 'Posílám...';
    showMessage('');

    addMessage('user', message);
    conversationHistory.push({ role: 'user', content: message });

    const typingDiv = addMessage('assistant', '…');

    try {
        const response = await fetch(API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                messages: conversationHistory,
                apiKey,
                model,
            }),
        });

        if (response.status === 401) {
            window.location.href = '../index.html';
            return;
        }

        let data = {};
        try {
            data = await response.json();
        } catch {}

        if (!response.ok) {
            throw new Error(data.error || `Chyba serveru (HTTP ${response.status})`);
        }

        const reply = data.message || 'Bez odpovědi.';
        typingDiv.querySelector('.message-content').innerHTML = escapeHtml(reply);
        conversationHistory.push({ role: 'assistant', content: reply });
        chatMessages.scrollTop = chatMessages.scrollHeight;
    } catch (error) {
        typingDiv.remove();
        addMessage('error', `Chyba: ${error.message}`);
        showMessage(error.message, 'error');
    } finally {
        sendBtn.disabled = false;
        sendBtn.textContent = 'Odeslat';
    }
}

clearBtn.addEventListener('click', () => {
    conversationHistory = [];
    chatMessages.innerHTML = '';
    showMessage('Chat vymazán.', 'info');
});

chatForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    await sendMessage();
});

userInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        sendMessage();
    }
});

// Load saved API key from localStorage (optional)
try {
    const savedKey = localStorage.getItem('ai_api_key');
    if (savedKey) {
        apiKeyInput.value = savedKey;
    }
} catch {}

apiKeyInput.addEventListener('change', () => {
    try {
        localStorage.setItem('ai_api_key', apiKeyInput.value);
    } catch {}
});