// PureMail v45 — Main Application Entrypoint, Core State & Split-Pane Resizer
import { initializeApp, getApps, getAuth, getFirestore, DEFAULT_FIREBASE_CONFIG, KEYS, SYSTEM_FOLDERS, PALETTE, FastDB, esc, sleep, renderAvatar, normalizePhotoUrl } from './shared.js';

import { contactsAutocompleteMethods } from './contacts-autocomplete.js';
import { richEditorMethods } from './rich-editor.js';
import { authFoldersFiltersMethods } from './auth-folders-filters.js';
import { mailboxSyncMethods } from './mailbox-sync.js';
import { uiReaderMethods } from './ui-reader.js';
import { replyForwardExportMethods } from './reply-forward-export.js';
import { actionsNavigationMethods } from './actions-navigation.js';
import { signaturesComposeMethods } from './signatures-compose.js';
import { tasksSettingsMethods } from './tasks-settings.js';

export const app = {
            fbConfig: { ...DEFAULT_FIREBASE_CONFIG },
            oauthClientId: '',
            slots: {},
            accounts: [],
            savedProfiles: [],
            accountScope: '',
            currentFolder: 'inbox',
            currentCategory: 'ALL',
            quickTab: 'all',
            searchQuery: '',
            searchExactMatch: true,
            searchIncludeAttachments: false, // false = Mail Text Only | true = Mail + Attachments
            searchSortBy: 'relevance',    // 'relevance' | 'date'
            searchScopeMode: 'anywhere',  // 'anywhere' (Entire Mail) | 'nospamtrash' | 'folder'
            searchFallbackUsed: false,
            threads: [],
            threadCache: new Map(),
            viewMap: new Map(),           // Session live thread arrays per viewKey
            completedViews: new Set(),    // Views completely loaded once in this session (0ms instant return!)
            folderCache: new Map(),       // IndexedDB persisted thread keys per viewKey
            harvestedContacts: new Map(), // Auto-harvested email -> { name, email, freq }
            contactPhotos: new Map(),     // Email -> verified profile picture URL
            contactSyncing: false,
            contactsSaveTimer: null,
            attachmentIdsByAcc: {},
            draftIdMap: new Map(), // Maps `${email}::msg::${msgId}` and `${email}::thread::${threadId}` -> Gmail draftId
            knownIds: {},
            lastHistoryId: {},
            activeKey: null,
            readerOnlyMode: false,
            _pendingSendQueue: new Map(),
            isResizingPane: false,
            minimizedThreads: [],
            composeSessions: [],
            activeComposeId: null,
            minimizedComposes: [],
            composeMaximized: false,
            hiddenMsgIds: {},
            collapsedMsgIds: {},
            selectedKeys: new Set(),
            replyMode: 'reply',
            inlineAtts: [],
            inlineFwdAtts: [],
            composeAtts: [],
            composeReplyMeta: {},
            activeComposeSigId: null,
            activeInlineSigId: null,
            lastInlineThreadKey: null,
            searchSelectedAccounts: [],
            recipChips: { compTo: [], compCc: [], compBcc: [], inlineFwdTo: [], inlineFwdCc: [], inlineFwdBcc: [], asFrom: [], asTo: [], frFrom: [], frTo: [] },
            colorPopoverEditorId: 'composeEditor',
            sizePopoverEditorId: 'composeEditor',
            editorLastColor: { composeEditor: '#4f46e5', inlineReplyEditor: '#4f46e5', sigEditor: '#4f46e5' },
            editorActiveFontSize: { composeEditor: 14, inlineReplyEditor: 14, sigEditor: 14 },
            inlineReplyState: { open: false, threadKey: null, msgId: null, scope: 'conv' },
            inlineFwdChain: null,
            composeFwdChain: null,
            nextPageTokens: {},
            loadingMorePage: false,
            sigStudioState: { activeScope: '', activeSlotId: 'sig_1', catalog: {}, defaults: {} },
            nfSelectedColor: 'indigo',
            scheduleTarget: 'compose',
            pinTaskState: { editTaskId: null, threadKey: null, msgId: null, senderLabel: '', snippetPreview: '' },
            prefs: { intervalSec: 15, notifications: true, desktopAlerts: true, sound: true, listPaneWidth: 390, sidebarMinimized: false, searchIncludeAttachments: false },
            syncTimer: null,
            syncWorker: null,
            swReg: null,
            notifiedMsgIds: new Set(),
            titleFlashTimer: null,
            idbSaveTimer: null,

            // Fast Pagination & Hover Prefetch
            loadReqId: 0,
            isPaginating: false,
            renderLimit: 80,
            hoverTimer: null,

            // Autocomplete & Contacts State
            acState: { inputEl: null, items: [], activeIdx: 0 },
            contactGroupFilter: 'ALL',
            contactsPickerTargetInputId: null,

            // Rich Editor Selection, Image & Link State
            savedRanges: {},
            selectedImg: null,
            selectedAnchor: null,
            activeEditorId: 'composeEditor',
            linkModalState: { editorId: 'composeEditor', mode: 'text', linkType: 'web', targetImg: null, targetAnchor: null },
            imgUrlTargetEditor: 'composeEditor',

            meta: {
                folderOrder: SYSTEM_FOLDERS.map(f => f.id),
                customFolders: [
                    { id: 'cf_clients', name: 'Clients', color: 'indigo', gmailLabelIds: {} },
                    { id: 'cf_finance', name: 'Invoices & Finance', color: 'emerald', gmailLabelIds: {} },
                    { id: 'cf_projects', name: 'Work Projects', color: 'amber', gmailLabelIds: {} }
                ],
                contacts: [],
                contactGroups: [
                    { id: 'cg_team', name: 'Team', color: 'indigo' },
                    { id: 'cg_clients', name: 'Clients', color: 'emerald' },
                    { id: 'cg_vip', name: 'VIP', color: 'amber' }
                ],
                threadFolders: {},
                threadCategories: {},
                filterRules: [],
                snoozed: {},
                tasks: [],
                signatures: {},
                signatureCatalog: {},
                signatureDefaults: {},
                sigPrefs: { autoNew: true, autoReply: true },
                metaUpdatedAt: 0,
                snippets: [],
                scheduled: []
            },

            async init() {
                this.initTheme();
                this.loadStorage();
                this.bindKeysAndOutsideClicks();
                this.bindRichEditors();
                ['compTo', 'compCc', 'compBcc', 'compSubject', 'compFrom'].forEach(fid => {
                    document.getElementById(fid)?.addEventListener('input', () => this.syncActiveComposeSessionFromDOM());
                });
                this.bindPaneResizer();
                this.bindEmailAutocompleteInputs();
                this.renderColorPicker();

                // v45: Flush any pending queued emails safely on exit without saving or restoring previous view state
                const handlePageExit = () => {
                    this.flushPendingSendsOnUnload();
                };
                window.addEventListener('beforeunload', handlePageExit);
                window.addEventListener('pagehide', handlePageExit);

                for (const acc of this.accounts) {
                    const slot = this.getSlot(acc.email);
                    if (acc.photoURL) this.contactPhotos.set(acc.email.toLowerCase(), normalizePhotoUrl(acc.photoURL));
                    slot.auth.onAuthStateChanged((u) => {
                        if (u && u.email?.toLowerCase() === acc.email.toLowerCase()) {
                            const pUrl = u.photoURL || u.providerData?.[0]?.photoURL || '';
                            if (pUrl) this.registerContactPhoto(acc.email, pUrl, u.displayName);
                        }
                    });
                }

                try {
                    const savedNotified = JSON.parse(localStorage.getItem('pm_notified_ids_v1') || '[]');
                    if (Array.isArray(savedNotified)) this.notifiedMsgIds = new Set(savedNotified.slice(-500));
                } catch (_) {}

                this.initStrongNotificationSystem();
                this.applySidebarState();
                this.updateShellVisibility();
                this.startSyncLoop();

                if (this.accounts.length > 0) {
                    const initialKey = this.getViewCacheKey();
                    // 0ms synchronous snapshot paint before IndexedDB or network resolves
                    try {
                        const quickSnap = JSON.parse(localStorage.getItem('pm_quick_snap_v1') || '{}');
                        if (Array.isArray(quickSnap[initialKey]) && quickSnap[initialKey].length) {
                            quickSnap[initialKey].forEach(th => {
                                if (th?.compositeKey) this.threadCache.set(th.compositeKey, th);
                            });
                            this.threads = quickSnap[initialKey];
                            this.viewMap.set(initialKey, quickSnap[initialKey]);
                            this.renderAll();
                        }
                    } catch (_) {}

                    await this.hydrateFastCache();
                    const cachedKeys = this.folderCache.get(initialKey);
                    if (cachedKeys?.length) {
                        const hydrated = cachedKeys.map(k => this.threadCache.get(k)).filter(Boolean);
                        if (hydrated.length) {
                            this.threads = hydrated;
                            this.viewMap.set(initialKey, hydrated);
                            this.renderAll();
                        }
                    }

                    this.resetListScroll();
                    this.resetReaderScroll();
                    this.loadCurrentMailbox();
                    this.fetchUserPhotos();
                    this.loadCloudMeta().then(() => {
                        this.syncGmailLabelsWithCustomFolders();
                        this.renderSidebar();
                    });
                    setTimeout(async () => {
                        await this.waitForUserPriorityClear();
                        await this.refreshAttachmentIdsIndex();
                        await this.waitForUserPriorityClear();
                        this.autoSyncAllMailContacts(false);
                    }, 6500);
                }
            },

            initTheme() {
                const t = localStorage.getItem(KEYS.THEME);
                const dark = t ? t === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
                document.documentElement.classList.toggle('dark', dark);
            },

            toggleTheme() {
                const dark = document.documentElement.classList.toggle('dark');
                localStorage.setItem(KEYS.THEME, dark ? 'dark' : 'light');
            },

            loadStorage() {
                try {
                    // v45: Clear any lingering view-state snapshot so every launch starts fresh
                    localStorage.removeItem(KEYS.VIEW_STATE);
                    const cfg = localStorage.getItem(KEYS.CFG);
                    if (cfg) this.fbConfig = JSON.parse(cfg);
                    this.oauthClientId = localStorage.getItem(KEYS.CLIENT_ID) || '';
                    const accs = localStorage.getItem(KEYS.ACCOUNTS);
                    if (accs) this.accounts = JSON.parse(accs);
                    const profs = localStorage.getItem(KEYS.PROFILES);
                    if (profs) this.savedProfiles = JSON.parse(profs);
                    const m = localStorage.getItem(KEYS.META);
                    if (m) {
                        const parsedM = JSON.parse(m);
                        this.meta = {
                            ...this.meta,
                            ...parsedM,
                            contacts: parsedM.contacts || [],
                            contactGroups: parsedM.contactGroups || this.meta.contactGroups
                        };
                    }
                    const p = localStorage.getItem(KEYS.PREFS);
                    if (p) this.prefs = { ...this.prefs, ...JSON.parse(p) };
                } catch (_) {}
                if (!this.prefs.listPaneWidth || isNaN(this.prefs.listPaneWidth)) this.prefs.listPaneWidth = 390;
                if (this.accounts.length > 0) {
                    this.accountScope = this.accounts[0].email;
                } else {
                    this.accountScope = '';
                }
                // Always start fresh on Inbox overview with closed reader & top scroll
                this.currentFolder = 'inbox';
                this.currentCategory = 'ALL';
                this.quickTab = 'all';
                this.searchQuery = '';
                this.activeKey = null;
                this.readerOnlyMode = false;
                this.minimizedThreads = [];
                this._bootRestoringView = false;
                this._pendingViewRestore = null;

                document.getElementById('firebaseJsonIn').value = JSON.stringify(this.fbConfig, null, 2);
                document.getElementById('oauthClientIdIn').value = this.oauthClientId;
                this.searchIncludeAttachments = Boolean(this.prefs.searchIncludeAttachments);
                document.getElementById('syncIntervalSelect').value = String(this.prefs.intervalSec);
                this.syncNotificationButtonsUI();
                this.syncSearchAttModeButtonUI();
            },

            savePrefs() {
                if (this._prefsSaveTimer) clearTimeout(this._prefsSaveTimer);
                this._prefsSaveTimer = setTimeout(() => {
                    try { localStorage.setItem(KEYS.PREFS, JSON.stringify(this.prefs)); } catch (_) {}
                }, 80);
            },

            // v45: Previous session view-state saving/restoration disabled so app always opens fresh
            saveViewStateNow() {},
            saveViewState() {},
            restoreSavedViewState() {},
            async applyPendingViewRestore() {},

            repairTruncatedEmailRecord(rec) {
                if (!rec?.email) return rec;
                const em = String(rec.email).toLowerCase().trim();
                const atIdx = em.indexOf('@');
                if (atIdx === 1 && rec.name && /^[a-zA-Z0-9._%+-]+$/.test(rec.name.trim())) {
                    const restoredEmail = (rec.name.trim() + em).toLowerCase();
                    return { ...rec, email: restoredEmail, name: restoredEmail.split('@')[0] };
                }
                return rec;
            },

            async hydrateFastCache() {
                try {
                    FastDB.set('activeThreadFull_v1', null);
                    if (Array.isArray(this.meta.contacts) && this.meta.contacts.length) {
                        let repairedSaved = false;
                        this.meta.contacts = this.meta.contacts.map(c => {
                            const fixed = this.repairTruncatedEmailRecord(c);
                            if (fixed.email !== c.email) repairedSaved = true;
                            return fixed;
                        });
                        if (repairedSaved) this.saveMeta();
                    }

                    const savedV3 = await FastDB.get('contactsCache_v3');
                    const legacyV2 = savedV3 ? null : await FastDB.get('contactsCache_v2');
                    const activeCache = savedV3 || legacyV2;
                    if (activeCache) {
                        if (Array.isArray(activeCache.harvested)) {
                            activeCache.harvested.forEach(([k, v]) => {
                                if (!v?.email) return;
                                const fixed = savedV3 ? v : this.repairTruncatedEmailRecord(v);
                                const prev = this.harvestedContacts.get(fixed.email);
                                const mergedAccs = [...new Set([...(prev?.accounts || []), ...(fixed.accounts || [])])];
                                this.harvestedContacts.set(fixed.email, {
                                    ...fixed,
                                    accounts: mergedAccs,
                                    freq: Math.max(prev?.freq || 0, fixed.freq || 1)
                                });
                            });
                            this._contactsDirty = true;
                        }
                        if (Array.isArray(activeCache.photos)) {
                            activeCache.photos.forEach(([k, v]) => {
                                if (v) this.contactPhotos.set(k, v);
                            });
                        }
                    }
                    const savedThreads = await FastDB.get('threadCache_v1');
                    if (Array.isArray(savedThreads)) {
                        savedThreads.forEach(([k, v]) => {
                            this.threadCache.set(k, v);
                            this.harvestContactsFromThread(v);
                        });
                    }
                    const savedFullLRU = await FastDB.get('fullThreadsLRU_v1');
                    if (Array.isArray(savedFullLRU)) {
                        savedFullLRU.forEach(([k, v]) => {
                            if (v?.compositeKey && v.fullLoaded && v.schemaV === 2) {
                                this.threadCache.set(k, v);
                            }
                        });
                    }
                    const savedFolders = await FastDB.get('folderCache_v1');
                    if (Array.isArray(savedFolders)) {
                        savedFolders.forEach(([k, v]) => this.folderCache.set(k, v));
                    }
                    if (!savedV3 && legacyV2) {
                        this.schedulePersistContactsCache();
                    }
                } catch (_) {}
            },

            schedulePersistContactsCache() {
                if (this.contactsSaveTimer) clearTimeout(this.contactsSaveTimer);
                this.contactsSaveTimer = setTimeout(() => {
                    FastDB.set('contactsCache_v3', {
                        harvested: [...this.harvestedContacts.entries()].slice(-5000),
                        photos: [...this.contactPhotos.entries()].slice(-4000)
                    });
                }, 1000);
            },

            getPhotoForEmail(email) {
                const em = String(email || '').trim().toLowerCase();
                if (!em) return '';
                if (this.contactPhotos.has(em)) return this.contactPhotos.get(em);
                const acc = this.accounts.find(a => a.email.toLowerCase() === em);
                if (acc?.photoURL) return acc.photoURL;
                const prof = this.savedProfiles.find(p => p.email.toLowerCase() === em);
                if (prof?.photoURL) return prof.photoURL;
                const savedCt = (this.meta.contacts || []).find(c => c.email?.toLowerCase() === em);
                if (savedCt?.photoURL) return savedCt.photoURL;
                return '';
            },

            registerContactPhoto(email, rawUrl, optName = '') {
                const em = String(email || '').trim().toLowerCase();
                const url = normalizePhotoUrl(rawUrl);
                if (!em || !url) return false;
                const prev = this.contactPhotos.get(em);
                this.contactPhotos.set(em, url);

                let accountUpdated = false;
                const acc = this.accounts.find(a => a.email.toLowerCase() === em);
                if (acc && acc.photoURL !== url) {
                    acc.photoURL = url;
                    if (optName && (!acc.displayName || acc.displayName === em.split('@')[0])) acc.displayName = optName;
                    accountUpdated = true;
                }
                const prof = this.savedProfiles.find(p => p.email.toLowerCase() === em);
                if (prof && prof.photoURL !== url) {
                    prof.photoURL = url;
                    accountUpdated = true;
                }
                if (accountUpdated) {
                    this.saveAccounts();
                    this.renderAccountControls();
                }
                if (prev !== url) {
                    this.schedulePersistContactsCache();
                    return true;
                }
                return false;
            },

            markUserPriorityWindow(ms = 2600) {
                this._userPriorityUntil = Math.max(this._userPriorityUntil || 0, Date.now() + ms);
            },

            async waitForUserPriorityClear() {
                let loops = 0;
                while (loops < 25 && ((this._activeUserOpenCount || 0) > 0 || Date.now() < (this._userPriorityUntil || 0))) {
                    loops++;
                    await sleep(140);
                }
            },

            schedulePersistFastCache() {
                if (this.idbSaveTimer) clearTimeout(this.idbSaveTimer);
                this.idbSaveTimer = setTimeout(() => {
                    const runIdlePersist = () => {
                        try {
                            const liteEntries = [...this.threadCache.entries()].slice(-450).map(([k, t]) => [k, {
                                ...t,
                                fullLoaded: false,
                                _searchBodyHydrated: false,
                                schemaV: 1,
                                attachments: [],
                                messages: (t.messages || []).slice(-3).map(m => ({
                                    ...m,
                                    plainBodyText: '',
                                    bodyHtml: `<p>${esc(m.snippet || '')}</p>`,
                                    attachments: []
                                }))
                            }]);
                            FastDB.set('threadCache_v1', liteEntries);
                            FastDB.set('folderCache_v1', [...this.folderCache.entries()]);

                            // Persist up to 45 full-body conversations (prioritizing task-linked + active + recent top threads) for 0ms instant open after reload
                            const taskThreadKeys = new Set((this.meta.tasks || []).filter(tk => !tk.done && tk.threadKey).map(tk => tk.threadKey));
                            const fullCandidates = [...this.threadCache.entries()]
                                .filter(([, t]) => t?.fullLoaded && t.schemaV === 2 && !t._hasDeferredMedia)
                                .sort(([ka, ta], [kb, tb]) => {
                                    const aPin = Number(taskThreadKeys.has(ka) || ka === this.activeKey);
                                    const bPin = Number(taskThreadKeys.has(kb) || kb === this.activeKey);
                                    if (aPin !== bPin) return bPin - aPin;
                                    return (tb._lastOpenedAt || tb._fullVerifiedAt || tb.lastDate || 0) - (ta._lastOpenedAt || ta._fullVerifiedAt || ta.lastDate || 0);
                                })
                                .slice(0, 45)
                                .map(([k, t]) => {
                                    const totalHtmlLen = (t.messages || []).reduce((s, m) => s + (m.bodyHtml?.length || 0), 0);
                                    if (totalHtmlLen > 650000) return null;
                                    return [k, {
                                        ...t,
                                        messages: (t.messages || []).map(m => ({
                                            ...m,
                                            plainBodyText: '',
                                            attachments: (m.attachments || []).map(a => ({
                                                ...a,
                                                inlineData: null,
                                                previewUrl: (a.previewUrl && a.previewUrl.length <= 120000) ? a.previewUrl : ''
                                            }))
                                        }))
                                    }];
                                })
                                .filter(Boolean);
                            FastDB.set('fullThreadsLRU_v1', fullCandidates);


                        } catch (_) {}
                    };
                    if (window.requestIdleCallback) window.requestIdleCallback(runIdlePersist, { timeout: 3500 });
                    else setTimeout(runIdlePersist, 60);
                }, 2200);
            },

            saveMeta() {
                this._contactsDirty = true;
                this.meta.metaUpdatedAt = Date.now();
                if (this._localMetaSaveTimer) clearTimeout(this._localMetaSaveTimer);
                this._localMetaSaveTimer = setTimeout(() => {
                    try { localStorage.setItem(KEYS.META, JSON.stringify(this.meta)); } catch (_) {}
                }, 90);
                if (this._cloudMetaSaveTimer) clearTimeout(this._cloudMetaSaveTimer);
                this._cloudMetaSaveTimer = setTimeout(() => {
                    this.saveCloudMeta();
                }, 1600);
            },

            saveAccounts() {
                localStorage.setItem(KEYS.ACCOUNTS, JSON.stringify(this.accounts));
                localStorage.setItem(KEYS.PROFILES, JSON.stringify(this.savedProfiles));
            },

            getSlot(emailKey = 'default') {
                const name = 'puremail_slot_' + emailKey.replace(/[^a-z0-9]/gi, '_');
                if (this.slots[name]) return this.slots[name];
                const existing = getApps().find(a => a.name === name);
                const appInst = existing || initializeApp(this.fbConfig, name);
                this.slots[name] = { auth: getAuth(appInst), db: getFirestore(appInst) };
                return this.slots[name];
            },

            updateShellVisibility() {
                const loggedIn = this.accounts.length > 0;
                document.getElementById('loginScreen').classList.toggle('hidden', loggedIn);
                const ws = document.getElementById('workspaceShell');
                ws.classList.toggle('hidden', !loggedIn);
                ws.classList.toggle('flex', loggedIn);
                if (!loggedIn) this.renderSavedProfiles();
                else this.renderAll();
            },

            renderSavedProfiles() {
                const wrap = document.getElementById('savedProfilesWrap');
                const list = document.getElementById('savedProfilesList');
                if (!this.savedProfiles.length) { wrap.classList.add('hidden'); return; }
                wrap.classList.remove('hidden');
                list.innerHTML = this.savedProfiles.map((p, idx) => `
                    <div class="flex items-center justify-between p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                        <button onclick="app.signInAccount('${esc(p.email)}')" class="flex items-center gap-2.5 text-left flex-1 min-w-0">
                            ${renderAvatar(p.photoURL, p.displayName, p.email, PALETTE[idx % PALETTE.length])}
                            <div class="min-w-0">
                                <div class="text-xs font-semibold truncate">${esc(p.displayName || p.email)}</div>
                                <div class="text-[11px] text-slate-400 truncate">${esc(p.email)}</div>
                            </div>
                        </button>
                        <button onclick="app.signInAccount('${esc(p.email)}')" class="px-2.5 py-1 rounded-lg bg-brand-50 dark:bg-brand-500/20 text-brand-700 dark:text-brand-300 text-[11px] font-semibold">Resume</button>
                    </div>
                `).join('');
            },

            // =====================================================================
            // HAZARD-FREE MANUALLY RESIZABLE SPLIT PANE (#paneResizer)
            // =====================================================================
            clampListPaneWidth(desiredPx) {
                const container = document.getElementById('splitContainer');
                const containerW = container?.clientWidth || Math.max(768, window.innerWidth - 300);
                const minW = 265;
                const maxW = Math.max(300, Math.min(containerW - 360, Math.floor(containerW * 0.68)));
                return Math.max(minW, Math.min(maxW, Math.round(desiredPx)));
            },

            bindPaneResizer() {
                const resizer = document.getElementById('paneResizer');
                const listPane = document.getElementById('listPane');
                const container = document.getElementById('splitContainer');
                if (!resizer || !listPane || !container) return;

                resizer.addEventListener('pointerdown', (e) => {
                    if (!this.activeKey || window.innerWidth < 768) return;
                    e.preventDefault();
                    this.isResizingPane = true;
                    document.body.classList.add('resizing-split');
                    try { resizer.setPointerCapture(e.pointerId); } catch (_) {}

                    const onMove = (ev) => {
                        if (!this.isResizingPane) return;
                        const anchor = this.captureThreadListAnchor();
                        const rect = container.getBoundingClientRect();
                        const rawW = ev.clientX - rect.left;
                        const clamped = this.clampListPaneWidth(rawW);
                        this.prefs.listPaneWidth = clamped;
                        listPane.style.width = `${clamped}px`;
                        if (anchor) this.restoreThreadListAnchor(anchor);
                    };

                    const onUp = (ev) => {
                        if (!this.isResizingPane) return;
                        this.isResizingPane = false;
                        document.body.classList.remove('resizing-split');
                        try { resizer.releasePointerCapture(ev.pointerId); } catch (_) {}
                        resizer.removeEventListener('pointermove', onMove);
                        resizer.removeEventListener('pointerup', onUp);
                        resizer.removeEventListener('pointercancel', onUp);
                        this.savePrefs();
                    };

                    resizer.addEventListener('pointermove', onMove);
                    resizer.addEventListener('pointerup', onUp);
                    resizer.addEventListener('pointercancel', onUp);
                });
            },

            exitReaderOnlyMode() {
                if (!this.activeKey) return;
                this.readerOnlyMode = false;
                this.updateSplitPaneLayout();
                this.renderThreadList();
                this.saveViewState();
            },

            updateSplitPaneLayout() {
                const listPane = document.getElementById('listPane');
                const resizer = document.getElementById('paneResizer');
                const readingPane = document.getElementById('readingPane');
                const backBtn = document.getElementById('readerBackBtn');
                const backLbl = document.getElementById('readerBackBtnLabel');
                const splitBtn = document.getElementById('readerShowSplitBtn');
                if (!listPane || !readingPane || !resizer) return;

                const autoAnchor = (!this._suppressListAutoAnchor && !this.readerOnlyMode) ? this.captureThreadListAnchor() : null;
                const hasOpenMail = Boolean(this.activeKey);
                if (!hasOpenMail) this.readerOnlyMode = false;
                const isMobile = window.innerWidth < 768;
                const fullReaderOnly = hasOpenMail && (isMobile || this.readerOnlyMode);

                if (backBtn) {
                    backBtn.className = fullReaderOnly
                        ? 'px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1 transition-colors'
                        : 'md:hidden p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800';
                }
                if (backLbl) backLbl.classList.toggle('hidden', !this.readerOnlyMode);
                if (splitBtn) {
                    splitBtn.classList.toggle('hidden', !(hasOpenMail && this.readerOnlyMode && !isMobile));
                    splitBtn.classList.toggle('inline-flex', Boolean(hasOpenMail && this.readerOnlyMode && !isMobile));
                }

                if (!hasOpenMail) {
                    listPane.style.width = '';
                    listPane.className = 'pane-smooth flex-1 w-full bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 flex flex-col h-full min-w-0 overflow-hidden';
                    resizer.className = 'hidden';
                    readingPane.className = 'pane-smooth hidden md:flex md:w-0 md:max-w-0 opacity-0 pointer-events-none flex-col bg-slate-50/50 dark:bg-slate-950 h-full min-w-0 overflow-hidden';
                } else if (fullReaderOnly) {
                    listPane.style.width = '';
                    listPane.className = 'hidden';
                    resizer.className = 'hidden';
                    readingPane.className = 'pane-smooth flex flex-1 w-full min-w-0 opacity-100 pointer-events-auto flex-col bg-slate-50/50 dark:bg-slate-950 h-full overflow-hidden';
                } else {
                    const clampedW = this.clampListPaneWidth(this.prefs.listPaneWidth || 390);
                    listPane.style.width = `${clampedW}px`;
                    listPane.className = 'pane-smooth shrink-0 bg-white dark:bg-slate-900 flex flex-col h-full min-w-0 overflow-hidden';
                    resizer.className = 'hidden md:flex w-1.5 hover:w-2 cursor-col-resize bg-slate-200/80 dark:bg-slate-800 hover:bg-brand-500 active:bg-brand-600 items-center justify-center shrink-0 select-none z-20 transition-colors group';
                    readingPane.className = 'pane-smooth flex flex-1 min-w-0 opacity-100 pointer-events-auto flex-col bg-slate-50/50 dark:bg-slate-950 h-full overflow-hidden';
                }

                if (autoAnchor && !isMobile && !fullReaderOnly) {
                    this.restoreThreadListAnchor(autoAnchor);
                }
            },

            ...contactsAutocompleteMethods,
            ...richEditorMethods,
            ...authFoldersFiltersMethods,
            ...mailboxSyncMethods,
            ...uiReaderMethods,
            ...replyForwardExportMethods,
            ...actionsNavigationMethods,
            ...signaturesComposeMethods,
            ...tasksSettingsMethods,
};

window.app = app;
if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', () => app.init());
} else {
    app.init();
}
