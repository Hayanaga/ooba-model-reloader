import { SlashCommand } from '../../../slash-commands/SlashCommand.js';
import { SlashCommandParser } from '../../../slash-commands/SlashCommandParser.js';
import { POPUP_TYPE, callGenericPopup } from '../../../popup.js';

const defaultSettings = {
    baseUrl: null
};

const OOBA_BASE_URL_CANDIDATES = [
    "http://localhost:5000",
    "http://localhost:5001",
];

/* ================================
   LOCAL STORAGE KEYS & DEFAULTS
================================ */

const OOBR_STORAGE_KEYS = {
    AUTO_REFRESH: 'ooba_reloader_auto_refresh',
    RELOAD_DELAY: 'ooba_reloader_reload_delay_ms',
};

const OOBR_DEFAULTS = {
    autoRefresh: true,
    reloadDelayMs: 500,
};

let availableModels = [];
let settings = { ...defaultSettings };
let refreshCountdownTimer = null;
let refreshCountdownRemaining = 0;


/* ================================
   LOCAL STORAGE HELPERS
================================ */

function getAutoRefreshEnabled() {
    const raw = localStorage.getItem(OOBR_STORAGE_KEYS.AUTO_REFRESH);
    if (raw === null) return OOBR_DEFAULTS.autoRefresh;
    return raw === 'true';
}

function getReloadDelayMs() {
    const raw = localStorage.getItem(OOBR_STORAGE_KEYS.RELOAD_DELAY);
    const parsed = Number(raw);

    if (!Number.isFinite(parsed) || parsed < 0) {
        return OOBR_DEFAULTS.reloadDelayMs;
    }

    return parsed;
}

function setAutoRefreshEnabled(value) {
    localStorage.setItem(
        OOBR_STORAGE_KEYS.AUTO_REFRESH,
        value ? 'true' : 'false'
    );
}

function setReloadDelayMs(ms) {
    const parsed = Number(ms);

    if (!Number.isFinite(parsed) || parsed < 0) {
        console.warn('[Ooba ReLoader] Invalid reload delay, ignoring:', ms);
        return;
    }

    localStorage.setItem(
        OOBR_STORAGE_KEYS.RELOAD_DELAY,
        String(parsed)
    );
}

function getReLoaderSettings() {
    return {
        autoRefreshEnabled: getAutoRefreshEnabled(),
        reloadDelayMs: getReloadDelayMs(),
    };
}

/* ///// */

const OobaStatus = {
    UNKNOWN: 'UNKNOWN',
    NOT_CONNECTED: 'NOT_CONNECTED',
    NO_MODEL: 'NO_MODEL',
    MODEL_ACTIVE: 'MODEL_ACTIVE',
    LOADING: 'LOADING',
};

let oobaState = {
    status: OobaStatus.UNKNOWN,
    connected: false,
    models: [],
    activeModel: null,
};

function registerExtensionsMenuButton() {
    const $menu = $('#extensionsMenu');
    if (!$menu.length) return;
    if ($('#ooba_reloader_button').length) return;

    $menu.append(`
        <div id="ooba_reloader_button"
             class="list-group-item flex-container flexGap5">
            <div class="fa-solid fa-arrows-rotate extensionsMenuExtensionButton"></div>
            Ooba ReLoader
        </div>
    `);

    $(document).on('click', '#ooba_reloader_button', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openOobaUI();
    });

}


jQuery(async () => {
    console.log('[Ooba ReLoader] Loaded');

    const reloaderSettings = getReLoaderSettings();
    console.log('[Ooba ReLoader] Settings loaded:', reloaderSettings);

    registerSlashCommand();
    await initOobaState();
    registerExtensionsMenuButton();
});

async function loadModelInOoba(baseUrl, modelId) {
    console.log(`[Ooba ReLoader] Sending load request for model: ${modelId}`);

    try {
        const response = await fetch(`${baseUrl}/v1/internal/model/load`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ model_name: modelId }),
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        console.log('[Ooba ReLoader] Load request accepted by Ooba');
        return true;

    } catch (err) {
        console.error('[Ooba ReLoader] Failed to load model:', err);
        return false;
    }
}

function waitAndReload() {
    const { autoRefreshEnabled, reloadDelayMs } = getReLoaderSettings();

    if (!autoRefreshEnabled) {
        console.log('[Ooba ReLoader] Auto refresh disabled, skipping reload');
        return;
    }


    if (refreshCountdownTimer) {
        clearInterval(refreshCountdownTimer);
        refreshCountdownTimer = null;
    }

    refreshCountdownRemaining = reloadDelayMs;

    console.log(
        `[Ooba ReLoader] Starting refresh countdown: ${reloadDelayMs}ms`
    );

    const statusText = document.getElementById('ooba-status-text');

    refreshCountdownTimer = setInterval(() => {
        refreshCountdownRemaining -= 100;

        const seconds = Math.max(
            0,
            (refreshCountdownRemaining / 1000).toFixed(1)
        );

        if (statusText) {
            statusText.textContent =
                `Refreshing in ${seconds}s`;
        }

        if (refreshCountdownRemaining <= 0) {
            clearInterval(refreshCountdownTimer);
            refreshCountdownTimer = null;

            console.log('[Ooba ReLoader] Countdown finished, reloading ST');
            location.reload();
        }

    }, 100);
}


function populateModelSelect(models) {
    const select = document.getElementById('ooba-model-select');
    const loadBtn = document.getElementById('ooba-load-btn');

    if (!select) {
        console.warn('[Ooba ReLoader] Select not found');
        return;
    }

    select.innerHTML = '';

    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Select a model';
    placeholder.disabled = true;
    placeholder.selected = true;
    select.appendChild(placeholder);

    for (const model of models) {
        const option = document.createElement('option');
        option.value = model.id;
        option.textContent = model.id;
        select.appendChild(option);
    }

    if (oobaState.activeModel) {
        select.value = oobaState.activeModel;
        loadBtn.disabled = true;
    }


    loadBtn.disabled = true;

    select.addEventListener('change', () => {
        loadBtn.disabled = !select.value;
    });

    console.log('[Ooba ReLoader] UI populated with models');
}

let activeOobaModel = {
    name: null,
    syncedAt: 0
};

const MODEL_SYNC_TTL = 2000; // ms

async function initOobaState() {
    console.log('[Ooba ReLoader] Initializing Ooba state');

    oobaState = {
        status: OobaStatus.UNKNOWN,
        connected: false,
        models: [],
        activeModel: null,
    };

    // 🔍 Autodetect baseUrl
    settings.baseUrl = await autodetectOobaBaseUrl();

    if (!settings.baseUrl) {
        oobaState.status = OobaStatus.NOT_CONNECTED;
        oobaState.connected = false;
        return oobaState;
    }

    const modelsResponse = await testOobaConnection(settings.baseUrl);

    if (!modelsResponse || !Array.isArray(modelsResponse.data)) {
        oobaState.status = OobaStatus.NOT_CONNECTED;
        oobaState.connected = false;
        return oobaState;
    }

    oobaState.connected = true;
    oobaState.models = modelsResponse.data;
    availableModels = modelsResponse.data;

    console.log(
        `[Ooba ReLoader] API reachable, models available: ${oobaState.models.length}`
    );


}

async function autodetectOobaBaseUrl() {
    for (const url of OOBA_BASE_URL_CANDIDATES) {
        console.log('[Ooba ReLoader] Probing:', url);
        const result = await testOobaConnection(url);
        if (result) {
            console.log('[Ooba ReLoader] Using Ooba API at:', url);
            return url;
        }
    }

    console.warn('[Ooba ReLoader] No reachable Ooba API found');
    return null;
}

async function syncActiveModelFromOoba(baseUrl) {
    try {
        const res = await fetch(
            `${baseUrl}/v1/internal/model/info`,
            { method: 'GET' }
        );

        if (!res.ok) return null;

        const data = await res.json();

        if (!data?.model_name) return null;

        return {
            name: data.model_name,
            syncedAt: Date.now()
        };

    } catch (err) {
        console.warn('[Ooba ReLoader] Failed to sync model:', err);
        return null;
    }
}

async function ensureActiveModel(baseUrl) {
    const now = Date.now();

    if (
        activeOobaModel.name &&
        now - activeOobaModel.syncedAt < MODEL_SYNC_TTL
    ) {
        return activeOobaModel;
    }

    const detected = await syncActiveModelFromOoba(baseUrl);

    if (detected) {
        activeOobaModel = detected;
    } else {
        activeOobaModel = { name: null, syncedAt: now };
    }

    return activeOobaModel;
}

async function testOobaConnection(baseUrl) {
    console.log('[Ooba] Texting connection with:', baseUrl);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    try {
        const response = await fetch(`${baseUrl}/v1/models`, {
            method: 'GET',
            headers: {
                'Content-Type': 'application/json',
            },
            signal: controller.signal,
        });

        console.log('[Ooba] Status:', response.status);

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        const data = await response.json();

        if (Array.isArray(data?.data)) {
            console.log(`[Ooba] Detected models: ${data.data.length}`);
        } else {
            console.warn('[Ooba] Unexpected response:', data);
        }

        console.log('[Ooba] Response models:', data);
        return data;

    } catch (err) {
        if (err.name === 'AbortError') {
            console.error('[Ooba] Timeout: Ooba did not respond');
        } else {
            console.error('[Ooba] Connection Error:', err);
        }
        return null;

    } finally {
        clearTimeout(timeout);
    }
}

function openOobaUI() {
    togglePanel();
}

/* ================================
   SLASH COMMAND
================================ */

function registerSlashCommand() {
    SlashCommandParser.addCommandObject(
        SlashCommand.fromProps({
            name: 'obloader',
            callback: async () => {
                openOobaUI();
                return 'OK';
            },
            helpString: 'Opens a menu to select and load a model via the Oobabooga WebUI Open AI compatible API.',
            returns: 'string',
        })
    );
}


/* ================================
   PANEL LOGIC
================================ */

function updatePanelStatus() {
    const indicator = document.getElementById('ooba-indicator');
    const text = document.getElementById('ooba-status-text');

    if (!indicator || !text) return;

    switch (oobaState.status) {
        case OobaStatus.NOT_CONNECTED:
            indicator.style.background = '#7f8c8d';
            text.textContent = 'Not connected to Ooba API';
            break;

        case OobaStatus.NO_MODEL:
            indicator.style.background = '#c0392b';
            text.textContent = 'No model loaded';
            break;

        case OobaStatus.MODEL_ACTIVE:
            indicator.style.background = '#27ae60';
            text.textContent = `Active model: ${oobaState.activeModel}`;
            break;

        case OobaStatus.LOADING:
            indicator.style.background = '#f39c12';
            text.textContent = 'Loading model...';
            break;

        default:
            indicator.style.background = '#7f8c8d';
            text.textContent = 'Unknown state';
    }
}


function togglePanel() {
    const popupExists = document.querySelector('.popup');
    popupExists ? closePanel() : openPanel();
}

async function openPanel() {
    if (document.querySelector('.popup')) {
        return;
    }

    const html = `
        <div id="ooba-panel" style="display:flex;flex-direction:column;gap:12px;">

            <div style="display:flex;align-items:center;gap:8px;">
                <div id="ooba-indicator"
                    style="width:12px;height:12px;border-radius:50%;background:#c0392b;">
                </div>
                <span id="ooba-status-text">No model active</span>
            </div>

            <select id="ooba-model-select">
                <option disabled selected>Models not loaded</option>
            </select>

            <button id="ooba-load-btn">Load Model</button>

            <hr>

            <label style="display:flex;align-items:center;gap:6px;">
                <input type="checkbox" id="ooba-auto-refresh-checkbox">
                Auto refresh after model load
            </label>

            <label style="display:flex;flex-direction:column;gap:4px;">
                <span>Refresh delay (ms)</span>
                <input
                    type="number"
                    id="ooba-refresh-delay-input"
                    min="0"
                    step="500"
                    style="width:120px;"
                >
            </label>

        </div>
    `;


    callGenericPopup(
        html,
        POPUP_TYPE.TEXT,
        {
            wide: false,
            large: false,
            okButton: false,
            cancelButton: false
        }
    );

    /* === INIT AUTO REFRESH SETTINGS UI === */

    const autoRefreshCheckbox =
        document.getElementById('ooba-auto-refresh-checkbox');
    const refreshDelayInput =
        document.getElementById('ooba-refresh-delay-input');

    if (autoRefreshCheckbox && refreshDelayInput) {
        autoRefreshCheckbox.checked = getAutoRefreshEnabled();
        refreshDelayInput.value = getReloadDelayMs();
    }

    /* === PERSIST SETTINGS ON CHANGE === */

    if (autoRefreshCheckbox) {
        autoRefreshCheckbox.addEventListener('change', () => {
            setAutoRefreshEnabled(autoRefreshCheckbox.checked);
            console.log(
                '[Ooba ReLoader] Auto refresh set to:',
                autoRefreshCheckbox.checked
            );
        });
    }

    if (refreshDelayInput) {
        refreshDelayInput.addEventListener('change', () => {
            setReloadDelayMs(refreshDelayInput.value);
            console.log(
                '[Ooba ReLoader] Reload delay set to:',
                refreshDelayInput.value,
                'ms'
            );
        });
    }


    const modelState = await ensureActiveModel(settings.baseUrl);

    if (modelState.name) {
        oobaState.activeModel = modelState.name;
        oobaState.status = OobaStatus.MODEL_ACTIVE;
    } else {
        oobaState.activeModel = null;
        oobaState.status = OobaStatus.NO_MODEL;
    }

    updatePanelStatus();
    populateModelSelect(availableModels);


    const loadBtn = document.getElementById('ooba-load-btn');
    const select = document.getElementById('ooba-model-select');

    loadBtn.addEventListener('click', async () => {
        const selectedModel = select.value;

        if (!selectedModel) {
            return;
        }

        console.log('[Ooba ReLoader] Load button pressed');

        // UI feedback
        loadBtn.disabled = true;
        loadBtn.textContent = 'Loading...';

        const indicator = document.getElementById('ooba-indicator');
        const statusText = document.getElementById('ooba-status-text');

        indicator.style.background = '#f39c12';
        statusText.textContent = 'Loading model...';

        const success = await loadModelInOoba(
            settings.baseUrl,
            selectedModel
        );

        if (!success) {
            indicator.style.background = '#c0392b';
            statusText.textContent = 'Failed to load model';
            loadBtn.disabled = false;
            loadBtn.textContent = 'Load Model';
            return;
        }

        waitAndReload();
    });

}

function closePanel() {
    $('.popup').remove();
}