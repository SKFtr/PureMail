// PureMail v45 — Main Application Entrypoint, Core State & Split-Pane Resizer
import { initializeApp, getApps, getAuth, setPersistence, browserLocalPersistence, getFirestore, DEFAULT_FIREBASE_CONFIG, KEYS, SYSTEM_FOLDERS, PALETTE, FastDB, esc, sleep, renderAvatar, normalizePhotoUrl, safeSetLocalStorage, setCookieBackup, getCookieBackup } from './shared.js?v=58';

import { contactsAutocompleteMethods } from './contacts-autocomplete.js?v=64';
import { richEditorMethods } from './rich-editor.js?v=58';
import { authFoldersFiltersMethods } from './auth-folders-filters.js?v=73';
import { mailboxSyncMethods } from './mailbox-sync.js?v=78';
import { uiReaderMethods } from './ui-reader.js?v=78';
import { replyForwardExportMethods } from './reply-forward-export.js?v=77';
import { actionsNavigationMethods } from './actions-navigation.js?v=77';
import { signaturesComposeMethods } from './signatures-compose.js?v=78';
import { tasksSettingsMethods } from './tasks-settings.js?v=74';

// Guarantee live SYSTEM_FOLDERS carries Archived, Snoozed (bell-slash), and Scheduled (clock) even before config-utils cache revalidates
(() => {
    const snz = SYSTEM_FOLDERS.find(f => f.id === 'snoozed');
    if (snz) snz.icon = 'ph-bell-slash';
    if (!SYSTEM_FOLDERS.some(f => f.id === 'archived')) {
        const archEntry = { id: 'archived', name: 'Archived', icon: 'ph-archive', q: '-in:inbox -in:trash -in:spam', labelMatch: 'ARCHIVED' };
        const allIdx = SYSTEM_FOLDERS.findIndex(f => f.id === 'allmail');
        if (allIdx >= 0) SYSTEM_FOLDERS.splice(allIdx, 0, archEntry);
        else SYSTEM_FOLDERS.push(archEntry);
    }
    if (!SYSTEM_FOLDERS.some(f => f.id === 'scheduled')) {
        const schedEntry = { id: 'scheduled', name: 'Scheduled', icon: 'ph-clock', q: '', labelMatch: null };
        const spamIdx = SYSTEM_FOLDERS.findIndex(f => f.id === 'spam');
        if (spamIdx >= 0) SYSTEM_FOLDERS.splice(spamIdx, 0, schedEntry);
        else SYSTEM_FOLDERS.push(schedEntry);
    }
})();

export const app = {
            fbConfig: { ...DEFAULT_FIREBASE_CONFIG },
            oauthClientId: '',
            workerUrl: '',
            workerSecret: '',
            workerLinkedAccounts: [],
            _configUpdatedAt: 0,
            _cloudLoadedAccounts: new Set(),
            slots: {},
            accounts: [],
            savedProfiles: [],
            accountScope: '',
            currentFolder: 'inbox',
            currentCategory: 'ALL',
            quickTab: 'all',
            searchQuery: '',
            searchExactMatch: false,          // Smart Match default (boosts exact words while finding partial/plural/IDs)
            searchIncludeAttachments: true,   // Search Mail + Attachments by default
            searchSortBy: 'date',             // 'date' (Newest first default) | 'older' (Very oldest first serially)
            searchScopeMode: 'anywhere',      // 'anywhere' (Entire Mail) | 'nospamtrash' | 'folder'
            searchFallbackUsed: false,
            bulkFolderActionMode: 'tag',      // 'tag' = Keep in Inbox | 'move' = Move from Inbox to Folder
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
            inlineRemovedAttKeys: new Set(),
            composeAtts: [],
            composeRemovedAttKeys: new Set(),
            composeReplyMeta: {},
            activeComposeSigId: null,
            activeInlineSigId: null,
            lastInlineThreadKey: null,
            searchSelectedAccounts: [],
            activeSearchAccounts: [],
            editingFilterRuleId: null,
            tableTargetEditorId: 'composeEditor',
            recipChips: { compTo: [], compCc: [], compBcc: [], inlineFwdTo: [], inlineFwdCc: [], inlineFwdBcc: [], asFrom: [], asTo: [], frFrom: [], frTo: [], snTo: [], snCc: [], snBcc: [] },
            colorPopoverEditorId: 'composeEditor',
            sizePopoverEditorId: 'composeEditor',
            fontPopoverEditorId: 'composeEditor',
            editorLastColor: { composeEditor: '#4f46e5', inlineReplyEditor: '#4f46e5', sigEditor: '#4f46e5', snippetEditor: '#4f46e5' },
            editorActiveFontSize: { composeEditor: 14, inlineReplyEditor: 14, sigEditor: 14, snippetEditor: 14 },
            editorActiveFontFamily: { composeEditor: 'sans', inlineReplyEditor: 'sans', sigEditor: 'sans', snippetEditor: 'sans' },
            inlineReplyState: { open: false, threadKey: null, msgId: null, scope: 'conv' },
            inlineFwdChain: null,
            composeFwdChain: null,
            nextPageTokens: {},
            loadingMorePage: false,
            sigStudioState: { activeScope: '', activeSlotId: 'sig_1', catalog: {}, defaults: {} },
            nfSelectedColor: 'indigo',
            scheduleTarget: 'compose',
            pinTaskState: { editTaskId: null, threadKey: null, msgId: null, senderLabel: '', snippetPreview: '' },
            prefs: { intervalSec: 15, notifications: true, desktopAlerts: true, sound: true, listPaneWidth: 390, sidebarMinimized: false, sysFoldersCollapsed: false, customFoldersCollapsed: false, readerFoldersCollapsed: false, readerCatsCollapsed: false, searchIncludeAttachments: true, searchIncludeAttachmentsV2: true },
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
                archivedIds: [],
                manualInboxMsgIds: {},
                forwardedOrigins: {},
                tasks: [],
                deletedTaskIds: [],
                deletedFolderIds: [],
                deletedScheduledIds: [],
                deletedRuleIds: [],
                deletedSnippetIds: [],
                snippetsSeededV71: false,
                signatures: {},
                signatureCatalog: {},
                signatureDefaults: {},
                sigPrefs: { autoNew: true, autoReply: true },
                metaUpdatedAt: 0,
                snippets: [],
                scheduled: []
            },

            async init() {
                try { navigator.storage?.persist?.(); } catch (_) {}
                this.initTheme();
                this.loadStorage();
                await this.hydrateVaultFromIndexedDB();
                await this.ensureScheduledPayloadsHydrated();
                this.bindKeysAndOutsideClicks();
                this.bindRichEditors();
                this.ensureReadymadeSnippetsSeeded?.();
                this.bindResizableMoveableImages?.();
                ['compTo', 'compCc', 'compBcc', 'compSubject', 'compFrom'].forEach(fid => {
                    document.getElementById(fid)?.addEventListener('input', () => this.syncActiveComposeSessionFromDOM());
                });
                this.bindPaneResizer();
                this.bindEmailAutocompleteInputs();
                this.bindSnippetRecipientAutocomplete?.();
                this.bindReliableEditorPaste?.();
                this.bindRecipientClickConvenience?.();
                this.renderColorPicker();

                const handlePageExit = () => {
                    this.flushPendingSendsOnUnload();
                    this.flushAllStorageImmediate();
                };
                window.addEventListener('beforeunload', handlePageExit);
                window.addEventListener('pagehide', handlePageExit);
                window.addEventListener('message', (ev) => {
                    if (ev?.data?.type === 'PM_WORKER_OAUTH_DONE') {
                        if (ev.data.ok) {
                            this.toast(`24/7 Cloud Offline Send activated for ${ev.data.email || 'account'}`);
                            this.syncScheduledWithCloudWorker(true).then(() => {
                                this.renderWorkerAccountsAuthList?.();
                            });
                        } else if (ev.data.message) {
                            this.toast(ev.data.message);
                        }
                    }
                });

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
                    // Proactively renew any expired/near-expired tokens right at startup before firing mailbox fetches
                    await Promise.all(this.accounts.map(acc =>
                        (!acc.expiresAt || acc.expiresAt - Date.now() < 12 * 60 * 1000)
                            ? this.silentRenewToken(acc).catch(() => false)
                            : Promise.resolve(true)
                    ));
                    this.armScheduledSendTimer();
                    this.syncScheduledWithCloudWorker(true).finally(() => {
                        this.dispatchDueScheduled();
                    });
                    this.loadCurrentMailbox();
                    this.fetchUserPhotos();
                    this.loadCloudMeta().then(() => {
                        this.syncGmailLabelsWithCustomFolders();
                        this.enforceActiveFiltersAcrossLoadedThreads?.();
                        this.armScheduledSendTimer();
                        this.dispatchDueScheduled();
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
                const t = localStorage.getItem(KEYS.THEME) || getCookieBackup('pm_theme_bak');
                const dark = t ? t === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
                document.documentElement.classList.toggle('dark', dark);
            },

            toggleTheme() {
                const dark = document.documentElement.classList.toggle('dark');
                const val = dark ? 'dark' : 'light';
                safeSetLocalStorage(KEYS.THEME, val);
                setCookieBackup('pm_theme_bak', val);
                this.prefs.theme = val;
                this.savePrefs(true);
            },

            getEffectiveOAuthClientId() {
                const stored = (this.oauthClientId || localStorage.getItem(KEYS.CLIENT_ID) || getCookieBackup('pm_cid_bak') || '').trim();
                if (stored) return stored;
                const activeProj = this.fbConfig?.projectId || DEFAULT_FIREBASE_CONFIG.projectId;
                const activeSender = String(this.fbConfig?.messagingSenderId || DEFAULT_FIREBASE_CONFIG.messagingSenderId || '');
                if (activeProj === 'webmail-01' || activeSender === '801311674379') {
                    return '801311674379-81r2b0vdh0thl2iu3q71j1qn2skcgnur.apps.googleusercontent.com';
                }
                return '';
            },

            syncSettingsInputsUI() {
                const fbIn = document.getElementById('firebaseJsonIn');
                if (fbIn) fbIn.value = JSON.stringify(this.fbConfig, null, 2);
                const cidIn = document.getElementById('oauthClientIdIn');
                if (cidIn) cidIn.value = this.getEffectiveOAuthClientId();
                const wUrlIn = document.getElementById('workerUrlIn');
                if (wUrlIn) wUrlIn.value = this.workerUrl || '';
                const wSecIn = document.getElementById('workerSecretIn');
                if (wSecIn) wSecIn.value = this.workerSecret || '';
                this.updateWorkerCallbackPreview?.();
                this.searchIncludeAttachments = this.prefs.searchIncludeAttachmentsV2 !== undefined ? Boolean(this.prefs.searchIncludeAttachmentsV2) : true;
                const syncSel = document.getElementById('syncIntervalSelect');
                if (syncSel) syncSel.value = String(this.prefs.intervalSec ?? 15);
                if (this.prefs.theme === 'dark' || this.prefs.theme === 'light') {
                    const isDark = this.prefs.theme === 'dark';
                    document.documentElement.classList.toggle('dark', isDark);
                    safeSetLocalStorage(KEYS.THEME, this.prefs.theme);
                    setCookieBackup('pm_theme_bak', this.prefs.theme);
                }
                this.syncNotificationButtonsUI();
                this.syncSearchAttModeButtonUI();
            },

            loadStorage() {
                try { localStorage.removeItem(KEYS.VIEW_STATE); } catch (_) {}
                try {
                    const cfg = localStorage.getItem(KEYS.CFG) || getCookieBackup('pm_cfg_bak');
                    if (cfg) {
                        const parsedCfg = JSON.parse(cfg);
                        if (parsedCfg?.apiKey) this.fbConfig = parsedCfg;
                    }
                } catch (_) {}
                try {
                    this.oauthClientId = this.getEffectiveOAuthClientId();
                    this.workerUrl = (localStorage.getItem('pm_cf_worker_url_v1') || getCookieBackup('pm_wurl_bak') || '').trim().replace(/\/+$/, '');
                    this.workerSecret = (localStorage.getItem('pm_cf_worker_sec_v1') || getCookieBackup('pm_wsec_bak') || '').trim();
                    const cachedLinked = JSON.parse(localStorage.getItem('pm_cf_worker_accs_v1') || '[]');
                    if (Array.isArray(cachedLinked)) this.workerLinkedAccounts = cachedLinked;
                    this._configUpdatedAt = Number(localStorage.getItem('pm_cfg_updated_at_v1') || getCookieBackup('pm_cfg_ts_bak') || 0);
                } catch (_) {}
                try {
                    const accs = localStorage.getItem(KEYS.ACCOUNTS);
                    if (accs) {
                        const parsedAccs = JSON.parse(accs);
                        if (Array.isArray(parsedAccs)) this.accounts = parsedAccs;
                    }
                } catch (_) {}
                try {
                    const profs = localStorage.getItem(KEYS.PROFILES);
                    if (profs) {
                        const parsedProfs = JSON.parse(profs);
                        if (Array.isArray(parsedProfs)) this.savedProfiles = parsedProfs;
                    }
                } catch (_) {}
                try {
                    const m = localStorage.getItem(KEYS.META);
                    if (m) {
                        const parsedM = JSON.parse(m);
                        this.meta = {
                            ...this.meta,
                            ...parsedM,
                            archivedIds: Array.isArray(parsedM.archivedIds) ? parsedM.archivedIds : (this.meta.archivedIds || []),
                            manualInboxMsgIds: (parsedM.manualInboxMsgIds && typeof parsedM.manualInboxMsgIds === 'object') ? parsedM.manualInboxMsgIds : (this.meta.manualInboxMsgIds || {}),
                            forwardedOrigins: (parsedM.forwardedOrigins && typeof parsedM.forwardedOrigins === 'object') ? parsedM.forwardedOrigins : (this.meta.forwardedOrigins || {}),
                            tasks: Array.isArray(parsedM.tasks) ? parsedM.tasks : (this.meta.tasks || []),
                            deletedTaskIds: Array.isArray(parsedM.deletedTaskIds) ? parsedM.deletedTaskIds : [],
                            deletedFolderIds: Array.isArray(parsedM.deletedFolderIds) ? parsedM.deletedFolderIds : [],
                            deletedScheduledIds: Array.isArray(parsedM.deletedScheduledIds) ? parsedM.deletedScheduledIds : [],
                            deletedRuleIds: Array.isArray(parsedM.deletedRuleIds) ? parsedM.deletedRuleIds : [],
                            deletedSnippetIds: Array.isArray(parsedM.deletedSnippetIds) ? parsedM.deletedSnippetIds : [],
                            contacts: Array.isArray(parsedM.contacts) ? parsedM.contacts : [],
                            contactGroups: Array.isArray(parsedM.contactGroups) ? parsedM.contactGroups : this.meta.contactGroups
                        };
                    }
                } catch (_) {}
                try {
                    const p = localStorage.getItem(KEYS.PREFS) || getCookieBackup('pm_prefs_bak');
                    if (p) this.prefs = { ...this.prefs, ...JSON.parse(p) };
                } catch (_) {}

                if (!this.prefs.listPaneWidth || isNaN(this.prefs.listPaneWidth)) this.prefs.listPaneWidth = 390;
                if (this.accounts.length > 0) {
                    const prefAcc = (this.prefs.lastSingleAccount && this.accounts.some(a => a.email === this.prefs.lastSingleAccount))
                        ? this.prefs.lastSingleAccount
                        : this.accounts[0].email;
                    this.accountScope = prefAcc;
                } else {
                    this.accountScope = '';
                }
                this.currentFolder = 'inbox';
                this.currentCategory = 'ALL';
                this.quickTab = 'all';
                this.searchQuery = '';
                this.activeKey = null;
                this.readerOnlyMode = false;
                this.minimizedThreads = [];
                this._bootRestoringView = false;
                this._pendingViewRestore = null;

                this.syncSettingsInputsUI();
            },

            mergeTaskArraysNonDestructive(localTasks = [], incomingTasks = [], deletedIds = []) {
                const delSet = new Set(Array.isArray(deletedIds) ? deletedIds : []);
                const map = new Map();
                const orderedIds = [];
                const ingest = (arr) => {
                    (Array.isArray(arr) ? arr : []).forEach(tk => {
                        if (!tk || !tk.id || delSet.has(tk.id)) return;
                        if (!map.has(tk.id)) {
                            orderedIds.push(tk.id);
                            map.set(tk.id, { ...tk });
                        } else {
                            const prev = map.get(tk.id);
                            if (Number(tk.updatedAt || 0) >= Number(prev.updatedAt || 0)) {
                                map.set(tk.id, { ...prev, ...tk });
                            }
                        }
                    });
                };
                // Put newer-modified list first so user manual ordering is preserved
                ingest(localTasks);
                ingest(incomingTasks);
                return orderedIds.map(id => map.get(id)).filter(Boolean);
            },

            async hydrateVaultFromIndexedDB() {
                try {
                    const vault = await FastDB.get('pm_vault_v1');
                    if (!vault || typeof vault !== 'object') return;
                    let restoredSomething = false;

                    if (vault.oauthClientId && (!this.oauthClientId || Number(vault.configUpdatedAt || 0) > Number(this._configUpdatedAt || 0))) {
                        this.oauthClientId = String(vault.oauthClientId).trim();
                        this._configUpdatedAt = Math.max(this._configUpdatedAt || 0, Number(vault.configUpdatedAt || 0));
                        safeSetLocalStorage(KEYS.CLIENT_ID, this.oauthClientId);
                        safeSetLocalStorage('pm_cfg_updated_at_v1', String(this._configUpdatedAt));
                        setCookieBackup('pm_cid_bak', this.oauthClientId);
                        restoredSomething = true;
                    }
                    if (vault.workerUrl && (!this.workerUrl || Number(vault.configUpdatedAt || 0) >= Number(this._configUpdatedAt || 0))) {
                        this.workerUrl = String(vault.workerUrl).trim().replace(/\/+$/, '');
                        safeSetLocalStorage('pm_cf_worker_url_v1', this.workerUrl);
                        setCookieBackup('pm_wurl_bak', this.workerUrl);
                        restoredSomething = true;
                    }
                    if (vault.workerSecret && (!this.workerSecret || Number(vault.configUpdatedAt || 0) >= Number(this._configUpdatedAt || 0))) {
                        this.workerSecret = String(vault.workerSecret).trim();
                        safeSetLocalStorage('pm_cf_worker_sec_v1', this.workerSecret);
                        setCookieBackup('pm_wsec_bak', this.workerSecret);
                        restoredSomething = true;
                    }
                    if (vault.fbConfig?.apiKey && Number(vault.configUpdatedAt || 0) > Number(this._configUpdatedAt || 0)) {
                        this.fbConfig = vault.fbConfig;
                        safeSetLocalStorage(KEYS.CFG, JSON.stringify(this.fbConfig));
                        restoredSomething = true;
                    }
                    if (vault.prefs && typeof vault.prefs === 'object') {
                        const vPrefsTs = Number(vault.prefs._updatedAt || 0);
                        const lPrefsTs = Number(this.prefs._updatedAt || 0);
                        if (vPrefsTs > lPrefsTs || (!lPrefsTs && Object.keys(vault.prefs).length > 0)) {
                            this.prefs = { ...this.prefs, ...vault.prefs };
                            safeSetLocalStorage(KEYS.PREFS, JSON.stringify(this.prefs));
                            setCookieBackup('pm_prefs_bak', JSON.stringify(this.prefs));
                            restoredSomething = true;
                        }
                    }
                    if (!this.accounts.length && Array.isArray(vault.accounts) && vault.accounts.length > 0 && !vault.explicitlySignedOutAll) {
                        this.accounts = vault.accounts;
                        this.accountScope = (this.prefs.lastSingleAccount && this.accounts.some(a => a.email === this.prefs.lastSingleAccount))
                            ? this.prefs.lastSingleAccount
                            : this.accounts[0].email;
                        safeSetLocalStorage(KEYS.ACCOUNTS, JSON.stringify(this.accounts));
                        restoredSomething = true;
                    }
                    if (Array.isArray(vault.savedProfiles) && vault.savedProfiles.length > this.savedProfiles.length) {
                        const pMap = new Map();
                        [...this.savedProfiles, ...vault.savedProfiles].forEach(p => { if (p?.email) pMap.set(p.email, p); });
                        this.savedProfiles = [...pMap.values()];
                        safeSetLocalStorage(KEYS.PROFILES, JSON.stringify(this.savedProfiles));
                        restoredSomething = true;
                    }
                    if (vault.meta && typeof vault.meta === 'object') {
                        const mergedDel = [...new Set([...(this.meta.deletedTaskIds || []), ...(vault.meta.deletedTaskIds || [])])].slice(-300);
                        const mergedDelFolders = [...new Set([...(this.meta.deletedFolderIds || []), ...(vault.meta.deletedFolderIds || [])])].slice(-300);
                        const mergedDelSched = [...new Set([...(this.meta.deletedScheduledIds || []), ...(vault.meta.deletedScheduledIds || [])])].slice(-400);
                        const mergedDelRules = [...new Set([...(this.meta.deletedRuleIds || []), ...(vault.meta.deletedRuleIds || [])])].slice(-300);
                        const mergedDelSnippets = [...new Set([...(this.meta.deletedSnippetIds || []), ...(vault.meta.deletedSnippetIds || [])])].slice(-300);
                        const mergedArchivedIds = [...new Set([...(this.meta.archivedIds || []), ...(vault.meta.archivedIds || [])])].slice(-1000);
                        const delSchedSet = new Set(mergedDelSched);
                        const delFolderSet = new Set(mergedDelFolders);
                        const vaultNewer = Number(vault.meta.metaUpdatedAt || 0) > Number(this.meta.metaUpdatedAt || 0);
                        const mergedTasks = vaultNewer
                            ? this.mergeTaskArraysNonDestructive(vault.meta.tasks, this.meta.tasks, mergedDel)
                            : this.mergeTaskArraysNonDestructive(this.meta.tasks, vault.meta.tasks, mergedDel);
                        const baseMeta = vaultNewer ? { ...this.meta, ...vault.meta } : { ...vault.meta, ...this.meta };
                        const filteredFolders = (baseMeta.customFolders || []).filter(cf => cf && !delFolderSet.has(cf.id));
                        const schedMap = new Map();
                        [...(this.meta.scheduled || []), ...(vault.meta.scheduled || [])].forEach(s => {
                            if (s && s.id && !delSchedSet.has(s.id)) schedMap.set(s.id, s);
                        });
                        const filteredScheduled = [...schedMap.values()];
                        if (vaultNewer || mergedTasks.length !== (this.meta.tasks || []).length || filteredFolders.length !== (this.meta.customFolders || []).length || filteredScheduled.length !== (this.meta.scheduled || []).length) {
                            this.meta = {
                                ...baseMeta,
                                customFolders: filteredFolders,
                                scheduled: filteredScheduled,
                                tasks: mergedTasks,
                                deletedTaskIds: mergedDel,
                                deletedFolderIds: mergedDelFolders,
                                filterRules: (baseMeta.filterRules || []).filter(r => r && !mergedDelRules.includes(r.id)),
                                snippets: (baseMeta.snippets || []).filter(s => s && !mergedDelSnippets.includes(s.id)),
                                snippetsSeededV71: Boolean(this.meta.snippetsSeededV71 || vault.meta.snippetsSeededV71),
                                forwardedOrigins: { ...(vault.meta.forwardedOrigins || {}), ...(this.meta.forwardedOrigins || {}) },
                                archivedIds: mergedArchivedIds,
                                deletedScheduledIds: mergedDelSched,
                                deletedRuleIds: mergedDelRules,
                                deletedSnippetIds: mergedDelSnippets,
                                metaUpdatedAt: Math.max(Number(this.meta.metaUpdatedAt || 0), Number(vault.meta.metaUpdatedAt || 0))
                            };
                            safeSetLocalStorage(KEYS.META, JSON.stringify(this.meta), this.meta);
                            restoredSomething = true;
                        }
                    }
                    if (restoredSomething) {
                        this.syncSettingsInputsUI();
                    }
                } catch (_) {}
            },

            persistVaultToIndexedDB(explicitlySignedOutAll = false) {
                if (this._vaultSaveTimer) clearTimeout(this._vaultSaveTimer);
                this._vaultSaveTimer = setTimeout(() => {
                    FastDB.set('pm_vault_v1', {
                        oauthClientId: this.oauthClientId || '',
                        workerUrl: this.workerUrl || '',
                        workerSecret: this.workerSecret || '',
                        fbConfig: this.fbConfig,
                        configUpdatedAt: Number(this._configUpdatedAt || 0),
                        prefs: { ...this.prefs },
                        accounts: this.accounts || [],
                        savedProfiles: this.savedProfiles || [],
                        explicitlySignedOutAll: Boolean(explicitlySignedOutAll && this.accounts.length === 0),
                        meta: { ...this.meta },
                        savedAt: Date.now()
                    });
                }, 40);
            },

            flushAllStorageImmediate() {
                try {
                    safeSetLocalStorage(KEYS.PREFS, JSON.stringify(this.prefs));
                    setCookieBackup('pm_prefs_bak', JSON.stringify(this.prefs));
                    if (this.oauthClientId) {
                        safeSetLocalStorage(KEYS.CLIENT_ID, this.oauthClientId);
                        setCookieBackup('pm_cid_bak', this.oauthClientId);
                    }
                    safeSetLocalStorage(KEYS.CFG, JSON.stringify(this.fbConfig));
                    safeSetLocalStorage(KEYS.ACCOUNTS, JSON.stringify(this.accounts));
                    safeSetLocalStorage(KEYS.PROFILES, JSON.stringify(this.savedProfiles));
                    safeSetLocalStorage(KEYS.META, JSON.stringify(this.meta), this.meta);
                    if (this.workerUrl) {
                        safeSetLocalStorage('pm_cf_worker_url_v1', this.workerUrl);
                        setCookieBackup('pm_wurl_bak', this.workerUrl);
                    }
                    if (this.workerSecret) {
                        safeSetLocalStorage('pm_cf_worker_sec_v1', this.workerSecret);
                        setCookieBackup('pm_wsec_bak', this.workerSecret);
                    }
                    FastDB.set('pm_vault_v1', {
                        oauthClientId: this.oauthClientId || '',
                        workerUrl: this.workerUrl || '',
                        workerSecret: this.workerSecret || '',
                        fbConfig: this.fbConfig,
                        configUpdatedAt: Number(this._configUpdatedAt || 0),
                        prefs: { ...this.prefs },
                        accounts: this.accounts || [],
                        savedProfiles: this.savedProfiles || [],
                        explicitlySignedOutAll: this.accounts.length === 0,
                        meta: { ...this.meta },
                        savedAt: Date.now()
                    });
                } catch (_) {}
            },

            savePrefs(userModified = true) {
                if (userModified) {
                    this.prefs._updatedAt = Date.now();
                }
                if (this._prefsSaveTimer) clearTimeout(this._prefsSaveTimer);
                const prefsJson = JSON.stringify(this.prefs);
                safeSetLocalStorage(KEYS.PREFS, prefsJson);
                setCookieBackup('pm_prefs_bak', prefsJson);
                this.persistVaultToIndexedDB();
                if (userModified && this.accounts.length > 0) {
                    if (this._cloudMetaSaveTimer) clearTimeout(this._cloudMetaSaveTimer);
                    this._cloudMetaSaveTimer = setTimeout(() => { this.saveCloudMeta(); }, 600);
                }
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
                    // One-time cleanup of any v76/v77 subject-stitched thread caches so every conversation stays strictly isolated to its own Gmail threadId
                    const alreadyPurgedStitched = localStorage.getItem('pm_purged_stitched_v78') === '1';
                    if (!alreadyPurgedStitched) {
                        safeSetLocalStorage('pm_purged_stitched_v78', '1');
                        try { localStorage.removeItem('pm_quick_snap_v1'); } catch (_) {}
                        await Promise.all([
                            FastDB.set('threadCache_v1', []),
                            FastDB.set('fullThreadsLRU_v1', []),
                            FastDB.set('folderCache_v1', []),
                            FastDB.set('activeThreadFull_v1', null)
                        ]);
                    } else {
                        const savedThreads = await FastDB.get('threadCache_v1');
                        if (Array.isArray(savedThreads)) {
                            savedThreads.forEach(([k, v]) => {
                                if (!v || v._stitchedCompanion) return;
                                this.threadCache.set(k, v);
                                this.harvestContactsFromThread(v);
                            });
                        }
                        const savedFullLRU = await FastDB.get('fullThreadsLRU_v1');
                        if (Array.isArray(savedFullLRU)) {
                            savedFullLRU.forEach(([k, v]) => {
                                if (v?.compositeKey && v.fullLoaded && v.schemaV === 2 && !v._stitchedCompanion) {
                                    this.threadCache.set(k, v);
                                }
                            });
                        }
                        const savedFolders = await FastDB.get('folderCache_v1');
                        if (Array.isArray(savedFolders)) {
                            savedFolders.forEach(([k, v]) => this.folderCache.set(k, v));
                        }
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

            saveMeta(immediate = false, bumpTimestamp = true) {
                this._contactsDirty = true;
                if (bumpTimestamp) {
                    this.meta.metaUpdatedAt = Date.now();
                }
                if (this._localMetaSaveTimer) clearTimeout(this._localMetaSaveTimer);
                if (immediate) {
                    safeSetLocalStorage(KEYS.META, JSON.stringify(this.meta), this.meta);
                } else {
                    this._localMetaSaveTimer = setTimeout(() => {
                        safeSetLocalStorage(KEYS.META, JSON.stringify(this.meta), this.meta);
                    }, 60);
                }
                this.persistVaultToIndexedDB();
                if (this._cloudMetaSaveTimer) clearTimeout(this._cloudMetaSaveTimer);
                if (immediate) {
                    this.saveCloudMeta();
                } else {
                    this._cloudMetaSaveTimer = setTimeout(() => {
                        this.saveCloudMeta();
                    }, 900);
                }
            },

            saveAccounts(explicitlySignedOutAll = false) {
                safeSetLocalStorage(KEYS.ACCOUNTS, JSON.stringify(this.accounts));
                safeSetLocalStorage(KEYS.PROFILES, JSON.stringify(this.savedProfiles));
                this.persistVaultToIndexedDB(explicitlySignedOutAll);
            },

            getSlot(emailKey = 'default') {
                const name = 'puremail_slot_' + String(emailKey || 'default').toLowerCase().replace(/[^a-z0-9]/gi, '_');
                if (this.slots[name]) return this.slots[name];
                const existing = getApps().find(a => a.name === name);
                const appInst = existing || initializeApp(this.fbConfig, name);
                const authInst = getAuth(appInst);
                try { setPersistence(authInst, browserLocalPersistence).catch(() => {}); } catch (_) {}
                this.slots[name] = { auth: authInst, db: getFirestore(appInst) };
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
                    readingPane.className = 'pane-smooth hidden md:flex md:w-0 md:max-w-0 opacity-0 pointer-events-none flex-col bg-white dark:bg-slate-900 h-full min-w-0 overflow-hidden';
                } else if (fullReaderOnly) {
                    listPane.style.width = '';
                    listPane.className = 'hidden';
                    resizer.className = 'hidden';
                    readingPane.className = 'pane-smooth flex flex-1 w-full min-w-0 opacity-100 pointer-events-auto flex-col bg-white dark:bg-slate-900 h-full overflow-hidden';
                } else {
                    const clampedW = this.clampListPaneWidth(this.prefs.listPaneWidth || 390);
                    listPane.style.width = `${clampedW}px`;
                    listPane.className = 'pane-smooth shrink-0 bg-white dark:bg-slate-900 flex flex-col h-full min-w-0 overflow-hidden';
                    resizer.className = 'hidden md:flex w-1.5 hover:w-2 cursor-col-resize bg-slate-200/80 dark:bg-slate-800 hover:bg-brand-500 active:bg-brand-600 items-center justify-center shrink-0 select-none z-20 transition-colors group';
                    readingPane.className = 'pane-smooth flex flex-1 min-w-0 opacity-100 pointer-events-auto flex-col bg-white dark:bg-slate-900 h-full overflow-hidden';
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
