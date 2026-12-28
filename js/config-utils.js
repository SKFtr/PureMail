// PureMail v45 — Firebase SDK Exports, Constants & Core Utilities
export { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/10.13.1/firebase-app.js';
export { getAuth, GoogleAuthProvider, signInWithPopup, signInWithCredential, signOut, setPersistence, browserLocalPersistence } from 'https://www.gstatic.com/firebasejs/10.13.1/firebase-auth.js';
export { getFirestore, doc, getDoc, setDoc } from 'https://www.gstatic.com/firebasejs/10.13.1/firebase-firestore.js';

export const DEFAULT_FIREBASE_CONFIG = {
    apiKey: "AIzaSyD2wUs-EbA-afe4rEArJBC2E61sKvKJEuQ",
    authDomain: "webmail-01.firebaseapp.com",
    projectId: "webmail-01",
    storageBucket: "webmail-01.firebasestorage.app",
    messagingSenderId: "801311674379",
    appId: "1:801311674379:web:06836bb49f982d550b770e",
    measurementId: "G-SPKC4RVGTR"
};

export const DEFAULT_OAUTH_CLIENT_ID = "801311674379-81r2b0vdh0thl2iu3q71j1qn2skcgnur.apps.googleusercontent.com";

export const KEYS = {
    CFG: 'pm_fb_cfg_v3',
    CLIENT_ID: 'pm_oauth_cid_v3',
    ACCOUNTS: 'pm_accounts_v3',
    PROFILES: 'pm_profiles_v3',
    META: 'pm_meta_v3',
    PREFS: 'pm_prefs_v3',
    THEME: 'pm_theme_v3',
    VIEW_STATE: 'pm_view_state_v1'
};

export const GMAIL_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';
export const SCOPES = 'https://mail.google.com/ https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/contacts.readonly https://www.googleapis.com/auth/contacts.other.readonly';

export const SYSTEM_FOLDERS = [
    { id: 'inbox', name: 'Inbox', icon: 'ph-tray', q: 'in:inbox', labelMatch: 'INBOX' },
    { id: 'starred', name: 'Starred', icon: 'ph-star', q: 'is:starred', labelMatch: 'STARRED' },
    { id: 'important', name: 'Important', icon: 'ph-bookmark-simple', q: 'is:important', labelMatch: 'IMPORTANT' },
    { id: 'snoozed', name: 'Snoozed', icon: 'ph-bell-slash', q: '', labelMatch: null },
    { id: 'sent', name: 'Sent', icon: 'ph-paper-plane-tilt', q: 'in:sent', labelMatch: 'SENT' },
    { id: 'drafts', name: 'Drafts', icon: 'ph-file-dashed', q: 'in:drafts', labelMatch: 'DRAFT' },
    { id: 'archived', name: 'Archived', icon: 'ph-archive', q: '-in:inbox -in:trash -in:spam', labelMatch: 'ARCHIVED' },
    { id: 'allmail', name: 'All Mail', icon: 'ph-folders', q: '-in:trash -in:spam', labelMatch: 'ALLMAIL' },
    { id: 'scheduled', name: 'Scheduled', icon: 'ph-clock', q: '', labelMatch: null },
    { id: 'spam', name: 'Spam', icon: 'ph-warning-octagon', q: 'in:spam', labelMatch: 'SPAM' },
    { id: 'trash', name: 'Trash', icon: 'ph-trash', q: 'in:trash', labelMatch: 'TRASH' }
];

export const CATEGORIES = [
    { id: 'ALL', name: 'All', icon: 'ph-tray', gmailLabel: null },
    { id: 'PRIMARY', name: 'Primary', icon: 'ph-user', gmailLabel: 'CATEGORY_PERSONAL' },
    { id: 'PROMOTIONS', name: 'Promotions', icon: 'ph-tag', gmailLabel: 'CATEGORY_PROMOTIONS' },
    { id: 'SOCIAL', name: 'Social', icon: 'ph-users', gmailLabel: 'CATEGORY_SOCIAL' },
    { id: 'UPDATES', name: 'Updates', icon: 'ph-bell-ringing', gmailLabel: 'CATEGORY_UPDATES' },
    { id: 'FORUMS', name: 'Forums', icon: 'ph-chats-circle', gmailLabel: 'CATEGORY_FORUMS' }
];

export const FOLDER_COLORS = [
    { id: 'indigo', dot: 'bg-indigo-500', chip: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30' },
    { id: 'emerald', dot: 'bg-emerald-500', chip: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30' },
    { id: 'amber', dot: 'bg-amber-500', chip: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30' },
    { id: 'rose', dot: 'bg-rose-500', chip: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30' },
    { id: 'purple', dot: 'bg-purple-500', chip: 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-500/15 dark:text-purple-300 dark:border-purple-500/30' },
    { id: 'sky', dot: 'bg-sky-500', chip: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30' }
];

export const PALETTE = ['bg-indigo-600', 'bg-emerald-600', 'bg-rose-600', 'bg-amber-600', 'bg-purple-600', 'bg-sky-600'];

// Persistent IndexedDB Fast Cache
export const FastDB = {
    dbPromise: null,
    open() {
        if (this.dbPromise) return this.dbPromise;
        this.dbPromise = new Promise((resolve) => {
            if (!window.indexedDB) return resolve(null);
            const req = indexedDB.open('PureMailFastDB_v1', 1);
            req.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => resolve(null);
        });
        return this.dbPromise;
    },
    async get(key) {
        const db = await this.open();
        if (!db) return null;
        return new Promise((resolve) => {
            try {
                const req = db.transaction('kv', 'readonly').objectStore('kv').get(key);
                req.onsuccess = () => resolve(req.result ?? null);
                req.onerror = () => resolve(null);
            } catch (_) { resolve(null); }
        });
    },
    async set(key, val) {
        const db = await this.open();
        if (!db) return;
        return new Promise((resolve) => {
            try {
                const tx = db.transaction('kv', 'readwrite');
                tx.objectStore('kv').put(val, key);
                tx.oncomplete = () => resolve(true);
                tx.onerror = () => resolve(false);
            } catch (_) { resolve(false); }
        });
    }
};

export function setCookieBackup(name, val) {
    try {
        const encoded = encodeURIComponent(String(val ?? ''));
        document.cookie = `${name}=${encoded}; path=/; max-age=34560000; SameSite=Lax`;
    } catch (_) {}
}

export function getCookieBackup(name) {
    try {
        const prefix = `${name}=`;
        const parts = (document.cookie || '').split(';');
        for (const raw of parts) {
            const c = raw.trim();
            if (c.startsWith(prefix)) {
                return decodeURIComponent(c.slice(prefix.length));
            }
        }
    } catch (_) {}
    return '';
}

export function safeSetLocalStorage(key, valStr, fallbackObjForMeta = null) {
    try {
        localStorage.setItem(key, valStr);
        return true;
    } catch (_) {
        try {
            localStorage.removeItem('pm_quick_snap_v1');
            localStorage.removeItem('pm_notified_ids_v1');
            localStorage.removeItem(KEYS.VIEW_STATE);
            localStorage.setItem(key, valStr);
            return true;
        } catch (_) {
            if (key === KEYS.META && fallbackObjForMeta && typeof fallbackObjForMeta === 'object') {
                try {
                    const slimContacts = (fallbackObjForMeta.contacts || [])
                        .filter(c => (c?.groups && c.groups.length > 0) || c?.company || c?.phone)
                        .slice(0, 400);
                    const slimMeta = { ...fallbackObjForMeta, contacts: slimContacts };
                    localStorage.setItem(key, JSON.stringify(slimMeta));
                    return true;
                } catch (_) {}
            }
        }
    }
    return false;
}

export function sanitizeForFirestore(val) {
    if (val === undefined) return null;
    if (val === null || typeof val !== 'object') return val;
    if (Array.isArray(val)) {
        return val.map(item => (item === undefined ? null : sanitizeForFirestore(item)));
    }
    const out = {};
    for (const [k, v] of Object.entries(val)) {
        if (v !== undefined && typeof v !== 'function') {
            out[k] = sanitizeForFirestore(v);
        }
    }
    return out;
}

export const esc = (s) => {
    const d = document.createElement('div');
    d.textContent = s ?? '';
    return d.innerHTML;
};

export const decodeHtmlEntities = (s) => {
    if (!s || !String(s).includes('&')) return s ?? '';
    const txt = document.createElement('textarea');
    txt.innerHTML = s;
    return txt.value;
};

export const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function formatInboxDateTime(ms) {
    const d = new Date(Number(ms) || Date.now());
    let hrs = d.getHours();
    const ampm = hrs >= 12 ? 'PM' : 'AM';
    hrs = hrs % 12;
    if (hrs === 0) hrs = 12;
    const mins = String(d.getMinutes()).padStart(2, '0');
    const day = d.getDate();
    const mon = MONTHS_SHORT[d.getMonth()];
    const year = d.getFullYear();
    return `${hrs}.${mins} ${ampm}, ${day} ${mon}, ${year}`;
}

export const sleep = (ms) => new Promise(r => setTimeout(r, ms));

export async function batchRun(items, limit, fn) {
    if (!items.length) return [];
    const out = new Array(items.length);
    let i = 0;
    async function worker() {
        while (i < items.length) {
            const idx = i++;
            out[idx] = await fn(items[idx], idx);
        }
    }
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return out;
}

export function b64DecodeUtf8(b64Url) {
    if (!b64Url) return '';
    try {
        const b64 = b64Url.replace(/-/g, '+').replace(/_/g, '/');
        const bin = atob(b64);
        return new TextDecoder('utf-8').decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
    } catch (_) { return ''; }
}

export function b64EncodeUtf8(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    bytes.forEach(b => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function encodeMimeSubject(str) {
    if (!str) return '';
    return /^[\x20-\x7E]*$/.test(str) ? str : `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(str)))}?=`;
}

export function normalizeHref(raw, forceMail = false) {
    const val = (raw || '').trim();
    if (!val) return '';
    if (forceMail) return val.toLowerCase().startsWith('mailto:') ? val : `mailto:${val}`;
    if (/^(https?:\/\/|mailto:|tel:)/i.test(val)) return val;
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) return `mailto:${val}`;
    return `https://${val}`;
}

export function extractEmailsFromHeader(raw) {
    if (!raw) return [];
    const results = [];
    String(raw).split(/[,;\n]+(?=(?:[^"]*"[^"]*")*[^"]*$)/).forEach(part => {
        const trimmed = part.trim();
        if (!trimmed) return;

        // 1. Angle-bracket format: "Display Name" <user@domain.com>, Name<user@domain.com>, or <user@domain.com>
        const angleMatch = trimmed.match(/^(?:"?([^"<]*)"?\s*)?<\s*([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\s*>$/);
        if (angleMatch) {
            results.push({
                name: (angleMatch[1] || '').replace(/^"+|"+$/g, '').trim(),
                email: angleMatch[2].toLowerCase().trim()
            });
            return;
        }

        // 2. Plain bare email address: user@domain.com (preserves 100% of characters before @)
        const bareMatch = trimmed.match(/^"?([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})"?$/);
        if (bareMatch) {
            results.push({
                name: '',
                email: bareMatch[1].toLowerCase().trim()
            });
            return;
        }

        // 3. Fallback anywhere in string: e.g. Name (user@domain.com) or Name user@domain.com
        const fallback = trimmed.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
        if (fallback) {
            const fullEmail = fallback[1].toLowerCase().trim();
            const leftoverName = trimmed.replace(fallback[0], '').replace(/[<>()"]/g, '').trim();
            results.push({ name: leftoverName, email: fullEmail });
        }
    });
    return results;
}

export function extractCleanEmailList(raw) {
    if (!raw) return [];
    const seen = new Set();
    const out = [];
    extractEmailsFromHeader(raw).forEach(p => {
        const em = (p.email || '').toLowerCase().trim();
        if (em && !seen.has(em)) {
            seen.add(em);
            out.push(em);
        }
    });
    return out;
}

export function formatEmailsOnly(raw) {
    return extractCleanEmailList(raw).join(', ');
}

export const loadedAvatarUrls = window.loadedAvatarUrls = new Set();
export const failedAvatarUrls = window.failedAvatarUrls = new Set();

export function renderAvatar(photo, name, email, bgClass = 'bg-indigo-600', size = 'w-8 h-8', round = 'rounded-xl') {
    const label = (name || email || 'U').trim();
    const parts = label.split(/\s+/);
    const init = ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || label[0].toUpperCase();
    const resolvedPhoto = normalizePhotoUrl(photo || window.app?.getPhotoForEmail?.(email) || '');
    const cleanEm = (email || '').trim().toLowerCase();
    const gravUrl = cleanEm.includes('@') ? `https://www.gravatar.com/avatar/${md5Hex(cleanEm)}?s=96&d=404` : '';

    let primarySrc = resolvedPhoto && !failedAvatarUrls.has(resolvedPhoto) ? resolvedPhoto : '';
    let fallbackSrc = gravUrl && !failedAvatarUrls.has(gravUrl) ? gravUrl : '';
    if (!primarySrc && fallbackSrc) {
        primarySrc = fallbackSrc;
        fallbackSrc = '';
    } else if (primarySrc === fallbackSrc) {
        fallbackSrc = '';
    }

    if (primarySrc) {
        const alreadyLoaded = loadedAvatarUrls.has(primarySrc);
        const imgOpacityCls = alreadyLoaded ? 'opacity-100' : 'opacity-0 transition-opacity duration-150';
        return `<span class="relative ${size} ${round} ${bgClass} text-white font-bold text-xs inline-flex items-center justify-center shrink-0 overflow-hidden select-none"><span>${esc(init)}</span><img src="${esc(primarySrc)}" data-fb="${esc(fallbackSrc)}" referrerpolicy="no-referrer" decoding="sync" alt="" class="absolute inset-0 w-full h-full object-cover ${imgOpacityCls}" onload="this.style.opacity='1';window.loadedAvatarUrls?.add(this.currentSrc||this.src);" onerror="window.failedAvatarUrls?.add(this.currentSrc||this.src);if(this.dataset.fb&&!window.failedAvatarUrls?.has(this.dataset.fb)&&this.src!==this.dataset.fb){this.src=this.dataset.fb;}else{this.remove();}"></span>`;
    }
    return `<span class="${size} ${round} ${bgClass} text-white font-bold text-xs inline-flex items-center justify-center shrink-0 select-none">${esc(init)}</span>`;
}

const md5Cache = new Map();
const MD5_K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0);
const MD5_S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
];

export function md5Hex(input) {
    const key = String(input || '').trim().toLowerCase();
    if (md5Cache.has(key)) return md5Cache.get(key);
    const bytes = Array.from(new TextEncoder().encode(key));
    const bitLen = bytes.length * 8;
    bytes.push(0x80);
    while ((bytes.length % 64) !== 56) bytes.push(0);
    const low = bitLen >>> 0;
    const high = Math.floor(bitLen / 0x100000000) >>> 0;
    for (let i = 0; i < 4; i++) bytes.push((low >>> (i * 8)) & 0xff);
    for (let i = 0; i < 4; i++) bytes.push((high >>> (i * 8)) & 0xff);

    let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    const M = new Uint32Array(16);
    for (let off = 0; off < bytes.length; off += 64) {
        for (let j = 0; j < 16; j++) {
            const p = off + j * 4;
            M[j] = (bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16) | (bytes[p + 3] << 24)) >>> 0;
        }
        let A = a0, B = b0, C = c0, D = d0;
        for (let i = 0; i < 64; i++) {
            let F, g;
            if (i < 16) { F = (B & C) | (~B & D); g = i; }
            else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
            else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
            else { F = C ^ (B | ~D); g = (7 * i) % 16; }
            F = (F + A + MD5_K[i] + M[g]) >>> 0;
            A = D; D = C; C = B;
            const s = MD5_S[i];
            B = (B + (((F << s) | (F >>> (32 - s))) >>> 0)) >>> 0;
        }
        a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
    }
    const toHexLE = (n) => [0, 8, 16, 24].map(sh => ((n >>> sh) & 0xff).toString(16).padStart(2, '0')).join('');
    const out = toHexLE(a0) + toHexLE(b0) + toHexLE(c0) + toHexLE(d0);
    if (md5Cache.size > 4000) md5Cache.clear();
    md5Cache.set(key, out);
    return out;
}

export function normalizePhotoUrl(raw) {
    let u = String(raw || '').trim();
    if (!u) return '';
    if (u.startsWith('//')) u = 'https:' + u;
    if (!/^https?:\/\//i.test(u)) return '';
    if (u.includes('googleusercontent.com') && u.startsWith('http://')) {
        u = u.replace(/^http:\/\//i, 'https://');
    }
    return u;
}

let sharedAudioCtx = null;
export function unlockAudioContext() {
    try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return null;
        if (!sharedAudioCtx) sharedAudioCtx = new Ctx();
        if (sharedAudioCtx.state === 'suspended') sharedAudioCtx.resume().catch(() => {});
        return sharedAudioCtx;
    } catch (_) { return null; }
}
['pointerdown', 'touchstart', 'keydown'].forEach(evt => {
    window.addEventListener(evt, unlockAudioContext, { passive: true });
});

export function playChime() {
    try {
        if (navigator.vibrate) {
            navigator.vibrate([240, 90, 240, 90, 340]);
        }
    } catch (_) {}
    try {
        const ctx = unlockAudioContext();
        if (!ctx) return;
        // Strong, clear 3-note ascending chime audible on desktop speakers and mobile devices
        const notes = [
            { freq: 659.25, delay: 0.00, dur: 0.28, vol: 0.28 },
            { freq: 880.00, delay: 0.13, dur: 0.30, vol: 0.30 },
            { freq: 1174.66, delay: 0.27, dur: 0.45, vol: 0.32 }
        ];
        notes.forEach(n => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(n.freq, ctx.currentTime + n.delay);
            gain.gain.setValueAtTime(0.001, ctx.currentTime + n.delay);
            gain.gain.exponentialRampToValueAtTime(n.vol, ctx.currentTime + n.delay + 0.025);
            gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + n.delay + n.dur);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(ctx.currentTime + n.delay);
            osc.stop(ctx.currentTime + n.delay + n.dur + 0.02);
        });
    } catch (_) {}
}

export function inferImageMime(mime, filename = '') {
    const m = String(mime || '').toLowerCase().trim();
    if (m.startsWith('image/')) return m;
    const cleanName = String(filename || '').split('?')[0].split('@')[0];
    const ext = cleanName.includes('.') ? cleanName.split('.').pop().toLowerCase() : '';
    const extMap = {
        png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
        webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon', avif: 'image/avif'
    };
    return extMap[ext] || '';
}


export async function compressImg(file, maxW = 540) {
    return new Promise((res, rej) => {
        const r = new FileReader();
        r.onerror = rej;
        r.onload = () => {
            const img = new Image();
            img.onerror = rej;
            img.onload = () => {
                const sc = img.width > maxW ? maxW / img.width : 1;
                const c = document.createElement('canvas');
                c.width = Math.max(1, Math.round(img.width * sc));
                c.height = Math.max(1, Math.round(img.height * sc));
                c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
                res(file.type === 'image/png' ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.86));
            };
            img.src = r.result;
        };
        r.readAsDataURL(file);
    });
}

