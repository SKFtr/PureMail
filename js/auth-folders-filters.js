// PureMail v45 — Multi-Account Auth, Gmail API Client, Custom Folders & Filter Rules
import { GoogleAuthProvider, signInWithPopup, signInWithCredential, signOut, KEYS, GMAIL_BASE, SCOPES, SYSTEM_FOLDERS, CATEGORIES, FOLDER_COLORS, PALETTE, esc, sleep, batchRun, renderAvatar, normalizePhotoUrl, getCookieBackup, extractEmailsFromHeader } from './shared.js?v=58';

export const authFoldersFiltersMethods = {
            // =====================================================================
            // MULTI-ACCOUNT AUTHENTICATION & GMAIL API CLIENT
            // =====================================================================
            async ensureSlotFirebaseAuth(acc) {
                if (!acc?.email) return null;
                const slot = this.getSlot(acc.email);
                if (slot.auth.currentUser) return slot;
                // 1. Wait up to 1.2s for Firebase IndexedDB auth session hydration
                await new Promise((resolve) => {
                    let settled = false;
                    const finish = () => { if (!settled) { settled = true; resolve(); } };
                    const timer = setTimeout(finish, 1200);
                    try {
                        const unsub = slot.auth.onAuthStateChanged(() => {
                            clearTimeout(timer);
                            try { unsub(); } catch (_) {}
                            finish();
                        });
                    } catch (_) {
                        clearTimeout(timer);
                        finish();
                    }
                });
                if (slot.auth.currentUser) return slot;
                // 2. Silently bind live Google OAuth accessToken / idToken into canonical slot.auth so Firestore works 100% after any reload!
                if (acc.accessToken || acc.idToken) {
                    try {
                        const cred = GoogleAuthProvider.credential(acc.idToken || null, acc.accessToken || null);
                        await signInWithCredential(slot.auth, cred);
                    } catch (_) {
                        if (acc.idToken && acc.accessToken) {
                            try {
                                await signInWithCredential(slot.auth, GoogleAuthProvider.credential(null, acc.accessToken));
                            } catch (_) {}
                        }
                    }
                }
                return slot.auth.currentUser ? slot : null;
            },

            async ensureGoogleIdentitySdk() {
                if (window.google?.accounts?.oauth2) return true;
                if (!document.querySelector('script[src*="accounts.google.com/gsi/client"]')) {
                    const s = document.createElement('script');
                    s.src = 'https://accounts.google.com/gsi/client';
                    s.async = true;
                    document.head.appendChild(s);
                }
                const deadline = Date.now() + 8000;
                while (Date.now() < deadline) {
                    if (window.google?.accounts?.oauth2) return true;
                    await sleep(80);
                }
                return Boolean(window.google?.accounts?.oauth2);
            },

            requestGoogleOAuthTokenDirect(clientId, hintEmail = '', promptMode = null) {
                return new Promise((resolve, reject) => {
                    let settled = false;
                    const finish = (err, resp) => {
                        if (settled) return;
                        settled = true;
                        clearTimeout(timer);
                        if (err) reject(err);
                        else resolve(resp);
                    };
                    const timer = setTimeout(() => {
                        finish(new Error('Google sign-in timed out. Please try again.'));
                    }, 180000);

                    try {
                        const effectivePrompt = promptMode !== null
                            ? promptMode
                            : (hintEmail ? '' : 'select_account');
                        const tc = google.accounts.oauth2.initTokenClient({
                            client_id: clientId,
                            scope: SCOPES,
                            ...(hintEmail ? { hint: hintEmail } : {}),
                            prompt: effectivePrompt,
                            error_callback: (err) => {
                                if (err?.type === 'popup_failed_to_open') {
                                    finish(new Error('Sign-in popup was blocked by the browser. Please allow popups for this site and click Sign in with Google again.'));
                                } else if (err?.type === 'popup_closed') {
                                    finish(new Error('Sign-in window was closed before completing login.'));
                                } else {
                                    finish(new Error(err?.message || 'Google OAuth popup could not complete.'));
                                }
                            },
                            callback: (resp) => {
                                if (resp?.error) {
                                    finish(new Error(resp.error_description || resp.error));
                                    return;
                                }
                                if (!resp?.access_token) {
                                    finish(new Error('No Gmail OAuth access token returned.'));
                                    return;
                                }
                                finish(null, resp);
                            }
                        });
                        tc.requestAccessToken({
                            prompt: effectivePrompt,
                            ...(hintEmail ? { hint: hintEmail } : {})
                        });
                    } catch (e) {
                        finish(e);
                    }
                });
            },

            async fetchGoogleProfileFromAccessToken(accessToken) {
                let email = '';
                let displayName = '';
                let photoURL = '';

                for (const ep of ['https://www.googleapis.com/oauth2/v3/userinfo', 'https://www.googleapis.com/oauth2/v2/userinfo']) {
                    try {
                        const r = await fetch(ep, { headers: { Authorization: `Bearer ${accessToken}` } });
                        if (r.ok) {
                            const d = await r.json();
                            email = (d.email || email || '').trim();
                            displayName = (d.name || displayName || '').trim();
                            photoURL = normalizePhotoUrl(d.picture || photoURL || '');
                            if (email) break;
                        }
                    } catch (_) {}
                }

                if (!email) {
                    const prof = await fetch(`${GMAIL_BASE}/profile`, {
                        headers: { Authorization: `Bearer ${accessToken}` }
                    }).then(r => (r.ok ? r.json() : null)).catch(() => null);
                    if (prof?.emailAddress) email = String(prof.emailAddress).trim();
                }

                if (!email) throw new Error('Could not verify Google account email address.');
                return {
                    email,
                    displayName: displayName || email.split('@')[0],
                    photoURL
                };
            },

            async signInAccount(hintEmail = '') {
                const banner = document.getElementById('loginBanner');
                banner?.classList.add('hidden');
                this.closeAllPopovers();
                try {
                    const clientId = (this.getEffectiveOAuthClientId
                        ? this.getEffectiveOAuthClientId()
                        : (this.oauthClientId || '801311674379-81r2b0vdh0thl2iu3q71j1qn2skcgnur.apps.googleusercontent.com')).trim();

                    let accessToken = '';
                    let idToken = '';
                    let expiresInSec = 3500;
                    let email = '';
                    let displayName = '';
                    let detectedPhoto = '';

                    // Keep popup invocation synchronous in the click gesture whenever GIS is already loaded
                    const gisReadyNow = Boolean(window.google?.accounts?.oauth2);
                    const gisAvailable = gisReadyNow || (clientId ? await this.ensureGoogleIdentitySdk() : false);

                    if (clientId && gisAvailable) {
                        const tokResp = await this.requestGoogleOAuthTokenDirect(clientId, hintEmail);
                        accessToken = tokResp.access_token;
                        expiresInSec = Number(tokResp.expires_in || 3500);

                        const prof = await this.fetchGoogleProfileFromAccessToken(accessToken);
                        email = prof.email;
                        displayName = prof.displayName;
                        detectedPhoto = prof.photoURL;

                        if (!this.oauthClientId) {
                            this.oauthClientId = clientId;
                        }

                        // Bind live Google OAuth accessToken into Firebase Auth slot for Firestore sync (uses zero client secret)
                        const canonicalSlot = this.getSlot(email);
                        try {
                            const fbCred = GoogleAuthProvider.credential(null, accessToken);
                            const fbRes = await signInWithCredential(canonicalSlot.auth, fbCred);
                            if (!detectedPhoto && fbRes?.user?.photoURL) {
                                detectedPhoto = normalizePhotoUrl(fbRes.user.photoURL);
                            }
                            if ((!displayName || displayName === email.split('@')[0]) && fbRes?.user?.displayName) {
                                displayName = fbRes.user.displayName;
                            }
                        } catch (_) {}
                    } else {
                        const tempKey = hintEmail ? hintEmail.toLowerCase() : `new_${Date.now()}`;
                        const popupSlot = this.getSlot(tempKey);
                        const provider = new GoogleAuthProvider();
                        SCOPES.split(' ').forEach(s => provider.addScope(s));
                        provider.setCustomParameters(hintEmail ? { login_hint: hintEmail } : { prompt: 'select_account' });

                        const res = await signInWithPopup(popupSlot.auth, provider);
                        const cred = GoogleAuthProvider.credentialFromResult(res);
                        if (!cred?.accessToken) throw new Error('No Gmail OAuth accessToken returned.');

                        accessToken = cred.accessToken;
                        idToken = cred.idToken || '';
                        email = res.user.email;
                        displayName = res.user.displayName || res.user.providerData?.[0]?.displayName || email.split('@')[0];
                        detectedPhoto = normalizePhotoUrl(res.user.photoURL || res.user.providerData?.[0]?.photoURL || res._tokenResponse?.photoUrl || '');

                        const canonicalSlot = this.getSlot(email);
                        if (canonicalSlot !== popupSlot) {
                            try {
                                await signInWithCredential(canonicalSlot.auth, cred);
                                await signOut(popupSlot.auth).catch(() => {});
                            } catch (_) {}
                        }
                    }

                    const idx = this.accounts.findIndex(a => a.email.toLowerCase() === email.toLowerCase());
                    if (!detectedPhoto && idx >= 0) detectedPhoto = this.accounts[idx].photoURL || '';
                    const accObj = {
                        email,
                        displayName: displayName || (idx >= 0 ? this.accounts[idx].displayName : email.split('@')[0]),
                        photoURL: detectedPhoto,
                        accessToken,
                        idToken,
                        expiresAt: Date.now() + Math.max(300, expiresInSec - 60) * 1000,
                        colorIdx: idx >= 0 ? this.accounts[idx].colorIdx : this.accounts.length,
                        unread: idx >= 0 ? (this.accounts[idx].unread || 0) : 0
                    };
                    if (idx >= 0) this.accounts[idx] = accObj;
                    else this.accounts.push(accObj);
                    if (detectedPhoto) this.contactPhotos.set(email.toLowerCase(), detectedPhoto);

                    const pIdx = this.savedProfiles.findIndex(p => p.email.toLowerCase() === email.toLowerCase());
                    if (pIdx >= 0) this.savedProfiles[pIdx] = { email, displayName: accObj.displayName, photoURL: accObj.photoURL };
                    else this.savedProfiles.push({ email, displayName: accObj.displayName, photoURL: accObj.photoURL });

                    this.accountScope = email;
                    this.prefs.lastSingleAccount = email;
                    this.savePrefs(false);
                    this.completedViews.clear();
                    this.saveAccounts(false);
                    document.getElementById('topAlertBanner')?.classList.add('hidden');

                    // Restore Tasks, Settings (prefs & theme), Google OAuth Web Client ID, Cloud Worker, Folders, Filters & Signatures from Cloud immediately upon login!
                    await this.loadCloudMeta(email).catch(() => {});

                    this.applySidebarState();
                    this.updateShellVisibility();
                    this.fetchUserPhotos();
                    this.syncGmailLabelsWithCustomFolders();
                    this.enforceActiveFiltersAcrossLoadedThreads?.();
                    this.refreshAttachmentIdsIndex();
                    this.autoSyncAllMailContacts(false);
                    await this.loadCurrentMailbox(true);
                    this.toast(`Connected ${email}`);
                } catch (err) {
                    const rawMsg = String(err?.message || err || 'Sign-in failed');
                    const msg = err?.code === 'auth/unauthorized-domain'
                        ? `Domain "${location.hostname || 'current host'}" is not authorized yet. Add this origin in Google Cloud Console → OAuth Web Client → Authorized JavaScript origins.`
                        : `Sign-in error: ${rawMsg}`;
                    if (banner) {
                        banner.textContent = msg;
                        banner.classList.remove('hidden');
                    }
                    this.toast(msg);
                }
            },

            silentRenewToken(acc) {
                if (!acc?.email) return Promise.resolve(false);
                const clientId = (this.getEffectiveOAuthClientId
                    ? this.getEffectiveOAuthClientId()
                    : (this.oauthClientId || localStorage.getItem(KEYS.CLIENT_ID) || getCookieBackup('pm_cid_bak') || '')).trim();
                if (!clientId || !window.google?.accounts?.oauth2) return Promise.resolve(false);
                this.oauthClientId = clientId;
                if (!this._renewInFlight) this._renewInFlight = new Map();
                if (this._renewInFlight.has(acc.email)) return this._renewInFlight.get(acc.email);

                const p = new Promise(resolve => {
                    let done = false;
                    const finish = (ok) => {
                        if (done) return;
                        done = true;
                        clearTimeout(timeoutId);
                        resolve(ok);
                    };
                    const timeoutId = setTimeout(() => finish(false), 12000);
                    try {
                        const tc = google.accounts.oauth2.initTokenClient({
                            client_id: clientId,
                            scope: SCOPES,
                            hint: acc.email,
                            prompt: '',
                            error_callback: () => finish(false),
                            callback: (resp) => {
                                if (resp?.access_token) {
                                    acc.accessToken = resp.access_token;
                                    acc.expiresAt = Date.now() + (Number(resp.expires_in || 3500) * 1000);
                                    this.saveAccounts(false);
                                    this.renderAccountControls();
                                    document.getElementById('topAlertBanner')?.classList.add('hidden');
                                    const slot = this.getSlot(acc.email);
                                    try {
                                        signInWithCredential(slot.auth, GoogleAuthProvider.credential(null, resp.access_token)).catch(() => {});
                                    } catch (_) {}
                                    finish(true);
                                } else {
                                    finish(false);
                                }
                            }
                        });
                        tc.requestAccessToken({ prompt: '' });
                    } catch (_) { finish(false); }
                }).finally(() => {
                    this._renewInFlight?.delete(acc.email);
                });

                this._renewInFlight.set(acc.email, p);
                return p;
            },

            removeAccount(email, skipConfirm = false) {
                const performSignOut = async () => {
                    // Flush all Tasks, Settings & OAuth Client ID to Cloud Firestore BEFORE disconnecting account!
                    try { await this.saveCloudMeta(); } catch (_) {}
                    const slot = this.getSlot(email);
                    try { await signOut(slot.auth); } catch (_) {}
                    this.accounts = this.accounts.filter(a => a.email !== email);
                    this.threads = this.threads.filter(t => t.accountEmail !== email);
                    this.completedViews.clear();
                    this.viewMap.clear();
                    this.minimizedThreads = this.minimizedThreads.filter(k => !k.startsWith(`${email}::`));
                    const removedSessionIds = new Set(this.composeSessions.filter(s => s.fromEmail === email).map(s => s.id));
                    this.composeSessions = this.composeSessions.filter(s => s.fromEmail !== email);
                    this.minimizedComposes = this.minimizedComposes.filter(id => !removedSessionIds.has(id));
                    if (this.activeComposeId && removedSessionIds.has(this.activeComposeId)) {
                        this.activeComposeId = null;
                        document.getElementById('composeModal')?.classList.add('hidden');
                    }
                    if (this.activeKey?.startsWith(`${email}::`)) this.activeKey = null;
                    if (this.accountScope === email) {
                        this.accountScope = this.accounts[0]?.email || '';
                        this.prefs.lastSingleAccount = this.accountScope;
                        this.savePrefs(false);
                    }
                    this.saveAccounts(this.accounts.length === 0);
                    this.flushAllStorageImmediate();
                    this.updateShellVisibility();
                    this.toast(`Signed out ${email} (Tasks & Settings preserved)`);
                };
                if (skipConfirm) return performSignOut();
                this.confirm(
                    'Sign Out Account?',
                    `Disconnect ${email} from PureMail? Your saved Tasks, Settings, and OAuth Web Client ID will stay safely preserved.`,
                    performSignOut
                );
            },

            async fetchUserPhotos() {
                let anyUpdated = false;
                await Promise.all(this.accounts.map(async (acc) => {
                    const slot = this.getSlot(acc.email);
                    const fbUser = slot.auth.currentUser;
                    let pic = normalizePhotoUrl(fbUser?.photoURL || fbUser?.providerData?.[0]?.photoURL || '');

                    if (!pic) {
                        for (const ep of ['https://www.googleapis.com/oauth2/v3/userinfo', 'https://www.googleapis.com/oauth2/v2/userinfo']) {
                            try {
                                const r = await fetch(ep, { headers: { Authorization: `Bearer ${acc.accessToken}` } });
                                if (r.ok) {
                                    const d = await r.json();
                                    pic = normalizePhotoUrl(d.picture || '');
                                    if (d.name && (!acc.displayName || acc.displayName === acc.email.split('@')[0])) acc.displayName = d.name;
                                    if (pic) break;
                                }
                            } catch (_) {}
                        }
                    }

                    if (!pic) {
                        try {
                            const r = await fetch('https://people.googleapis.com/v1/people/me?personFields=photos,names', {
                                headers: { Authorization: `Bearer ${acc.accessToken}` }
                            });
                            if (r.ok) {
                                const d = await r.json();
                                pic = normalizePhotoUrl((d.photos || []).find(p => p.url && !p.default)?.url || d.photos?.[0]?.url || '');
                            }
                        } catch (_) {}
                    }

                    if (pic) {
                        if (this.registerContactPhoto(acc.email, pic, acc.displayName)) anyUpdated = true;
                    }
                }));

                if (anyUpdated) {
                    this.saveAccounts();
                    this.renderAccountControls();
                    this.renderThreadList();
                    if (this.activeKey) this.renderReader();
                }
            },

            async gmailReq(email, path, opts = {}, retry = 0) {
                const acc = this.accounts.find(a => a.email === email);
                if (!acc) throw new Error('Account missing');
                if (retry === 0 && acc.expiresAt && (acc.expiresAt - Date.now() < 2 * 60 * 1000) && this.oauthClientId) {
                    await this.silentRenewToken(acc).catch(() => false);
                }

                const isGet = !opts.method || opts.method.toUpperCase() === 'GET';
                const timeoutMs = opts.timeoutMs || (isGet ? 8500 : 20000);
                const ctrl = (!opts.signal && typeof AbortController !== 'undefined') ? new AbortController() : null;
                const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, timeoutMs) : null;

                let res;
                try {
                    res = await fetch(`${GMAIL_BASE}${path}`, {
                        ...opts,
                        signal: opts.signal || ctrl?.signal,
                        headers: {
                            Authorization: `Bearer ${acc.accessToken}`,
                            'Content-Type': 'application/json',
                            ...(opts.headers || {})
                        }
                    });
                } catch (netErr) {
                    if (timer) clearTimeout(timer);
                    if (isGet && retry < 1) {
                        await sleep(150);
                        return this.gmailReq(email, path, opts, retry + 1);
                    }
                    throw netErr;
                } finally {
                    if (timer) clearTimeout(timer);
                }

                if (res.status === 401) {
                    const renewed = await this.silentRenewToken(acc);
                    if (renewed && retry < 1) return this.gmailReq(email, path, opts, retry + 1);
                    this.showTopBanner(`Session expired for ${email}. Click Reconnect to refresh Gmail access.`, 'Reconnect', () => this.signInAccount(email));
                    throw new Error('Token expired');
                }

                if (res.status === 429 || res.status === 403) {
                    const errJson = await res.clone().json().catch(() => ({}));
                    const reason = errJson?.error?.errors?.[0]?.reason || '';
                    const isQuota = res.status === 429 || /quota|rateLimit|userRateLimit/i.test(reason + (errJson?.error?.message || ''));
                    if (isQuota) {
                        if (retry < 2) {
                            await sleep(1200 * (retry + 1));
                            return this.gmailReq(email, path, opts, retry + 1);
                        }
                        throw new Error('Gmail burst rate limit reached — cooling down automatically');
                    }
                    this.showTopBanner(`Permission needed on ${email} for full folder/delete actions.`, 'Grant Access', () => this.signInAccount(email));
                    throw new Error(errJson?.error?.message || 'Permission denied');
                }

                if (res.status === 204) return {};
                const txt = await res.text();
                if (!res.ok) throw new Error(txt || `HTTP ${res.status}`);
                return txt ? JSON.parse(txt) : {};
            },

            showTopBanner(text, btnLabel, fn) {
                const b = document.getElementById('topAlertBanner');
                document.getElementById('topAlertText').textContent = text;
                const btn = document.getElementById('topAlertAction');
                btn.textContent = btnLabel;
                btn.onclick = fn;
                b.classList.remove('hidden');
                b.classList.add('flex');
            },

            async refreshAttachmentIdsIndex() {
                await Promise.all(this.accounts.map(async (acc) => {
                    try {
                        const res = await this.gmailReq(acc.email, '/threads?maxResults=500&q=has:attachment');
                        const set = new Set((res.threads || []).map(x => x.id));
                        this.attachmentIdsByAcc[acc.email] = set;
                        set.forEach(tid => {
                            const th = this.threadCache.get(`${acc.email}::${tid}`);
                            if (th) th.hasAttachment = true;
                        });
                    } catch (_) {}
                }));
                this.renderThreadList();
            },

            getTaskAccountEmail(tk) {
                if (tk?.accountEmail && tk.accountEmail !== 'ALL') return tk.accountEmail;
                if (tk?.threadKey && tk.threadKey.includes('::')) return tk.threadKey.split('::')[0];
                return this.accounts[0]?.email || '';
            },

            getScopedTasks(scope = this.accountScope) {
                const all = this.meta.tasks || [];
                if (!scope || scope === 'ALL') return all;
                const scLow = scope.toLowerCase();
                return all.filter(tk => this.getTaskAccountEmail(tk).toLowerCase() === scLow);
            },

            getScopedFilterRules(scope = this.accountScope) {
                const all = this.meta.filterRules || [];
                if (!scope || scope === 'ALL') return all;
                const scLow = scope.toLowerCase();
                const primaryLow = (this.accounts[0]?.email || '').toLowerCase();
                return all.filter(r => {
                    if (!r.accountEmail) return scLow === primaryLow;
                    return r.accountEmail === 'ALL' || r.accountEmail.toLowerCase() === scLow;
                });
            },

            getScopedSnippets(scope = this.accountScope) {
                const all = this.meta.snippets || [];
                if (!scope || scope === 'ALL') return all;
                const scLow = scope.toLowerCase();
                const primaryLow = (this.accounts[0]?.email || '').toLowerCase();
                return all.filter(s => {
                    if (!s.accountEmail) return scLow === primaryLow;
                    return s.accountEmail === 'ALL' || s.accountEmail.toLowerCase() === scLow;
                });
            },

            suppressFolderLabel(ck, folderId, ms = 45000) {
                if (!this._suppressedFolderTags) this._suppressedFolderTags = new Map();
                this._suppressedFolderTags.set(`${ck}::${folderId}`, Date.now() + ms);
            },

            isFolderLabelSuppressed(ck, folderId) {
                const until = this._suppressedFolderTags?.get(`${ck}::${folderId}`);
                if (!until) return false;
                if (Date.now() > until) {
                    this._suppressedFolderTags.delete(`${ck}::${folderId}`);
                    return false;
                }
                return true;
            },

            getThreadCustomFolderIds(t) {
                if (!t?.compositeKey) return [];
                const ck = t.compositeKey;
                const set = new Set((this.meta.threadFolders[ck] || []).filter(fid => !this.isFolderLabelSuppressed(ck, fid)));
                const lbls = t.labelIds || [];
                if (lbls.length && t.accountEmail) {
                    (this.meta.customFolders || []).forEach(cf => {
                        const gid = cf.gmailLabelIds?.[t.accountEmail];
                        if (gid && gid !== '__pending__' && lbls.includes(gid) && !this.isFolderLabelSuppressed(ck, cf.id)) {
                            set.add(cf.id);
                        }
                    });
                }
                const merged = [...set].filter(fid => (this.meta.customFolders || []).some(cf => cf.id === fid));
                const prevArr = this.meta.threadFolders[ck] || [];
                if (merged.length !== prevArr.length || merged.some((v, idx) => v !== prevArr[idx])) {
                    this.meta.threadFolders[ck] = merged;
                }
                return merged;
            },

            getScopedCustomFolders(scope = this.accountScope) {
                const folders = this.meta.customFolders || [];
                if (!scope || scope === 'ALL') return folders;
                const usedInScope = new Set();
                Object.entries(this.meta.threadFolders || {}).forEach(([ck, arr]) => {
                    if (ck.startsWith(`${scope}::`) && Array.isArray(arr)) arr.forEach(fid => usedInScope.add(fid));
                });
                return folders.filter(cf => {
                    const map = cf.gmailLabelIds || {};
                    return Boolean(map[scope]) || Object.keys(map).length === 0 || usedInScope.has(cf.id);
                });
            },

            isRecentlyDeletedFolderName(name) {
                const key = String(name || '').trim().toLowerCase();
                if (!key || !this._recentlyDeletedFolderNames) return false;
                const until = this._recentlyDeletedFolderNames.get(key);
                if (!until) return false;
                if (Date.now() > until) {
                    this._recentlyDeletedFolderNames.delete(key);
                    return false;
                }
                return true;
            },

            async syncGmailLabelsWithCustomFolders() {
                const defaultStarterIds = new Set(['cf_clients', 'cf_finance', 'cf_projects']);
                const delFolderSet = new Set(this.meta.deletedFolderIds || []);
                this.meta.customFolders = (this.meta.customFolders || []).filter(cf => cf && !cf._deleted && !delFolderSet.has(cf.id));
                for (const acc of this.accounts) {
                    try {
                        const data = await this.gmailReq(acc.email, '/labels');
                        const userLabels = (data.labels || []).filter(l => l.type === 'user' && !l.name.startsWith('CATEGORY_'));
                        const validLabelIds = new Set(userLabels.map(l => l.id));

                        for (const cf of this.meta.customFolders) {
                            const curId = cf.gmailLabelIds?.[acc.email];
                            if (curId && curId !== '__pending__' && !validLabelIds.has(curId)) {
                                delete cf.gmailLabelIds[acc.email];
                            }
                        }

                        for (const cf of this.meta.customFolders) {
                            cf.gmailLabelIds = cf.gmailLabelIds || {};
                            if (cf.gmailLabelIds[acc.email] && cf.gmailLabelIds[acc.email] !== '__pending__') continue;
                            const match = userLabels.find(l => l.name.toLowerCase() === cf.name.toLowerCase());
                            if (match) cf.gmailLabelIds[acc.email] = match.id;
                        }

                        userLabels.slice(0, 40).forEach((gl, idx) => {
                            const syntheticId = 'cf_' + acc.email.replace(/[^a-z0-9]/gi, '_') + '_' + gl.id.replace(/[^a-z0-9]/gi, '');
                            if (delFolderSet.has(syntheticId) || this.isRecentlyDeletedFolderName(gl.name)) {
                                return;
                            }
                            const alreadyLinkedToAcc = this.meta.customFolders.find(c => c.gmailLabelIds?.[acc.email] === gl.id);
                            if (alreadyLinkedToAcc) {
                                alreadyLinkedToAcc.name = gl.name;
                                return;
                            }
                            const sameNameFolder = this.meta.customFolders.find(c => c.name.toLowerCase() === gl.name.toLowerCase());
                            if (sameNameFolder) {
                                sameNameFolder.gmailLabelIds = sameNameFolder.gmailLabelIds || {};
                                sameNameFolder.gmailLabelIds[acc.email] = gl.id;
                            } else {
                                this.meta.customFolders.push({
                                    id: syntheticId,
                                    name: gl.name,
                                    color: FOLDER_COLORS[idx % FOLDER_COLORS.length].id,
                                    gmailLabelIds: { [acc.email]: gl.id }
                                });
                            }
                        });
                    } catch (_) {}
                }

                const usedFolderIds = new Set(Object.values(this.meta.threadFolders || {}).flat());
                const hasRealAccountFolders = this.meta.customFolders.some(cf =>
                    cf.gmailLabelIds && Object.values(cf.gmailLabelIds).some(v => v && v !== '__pending__')
                );
                if (hasRealAccountFolders) {
                    this.meta.customFolders = this.meta.customFolders.filter(cf =>
                        !defaultStarterIds.has(cf.id) ||
                        usedFolderIds.has(cf.id) ||
                        (cf.gmailLabelIds && Object.keys(cf.gmailLabelIds).length > 0)
                    );
                }

                this.threadCache.forEach(th => { this.getThreadCustomFolderIds(th); });
                this.saveMeta(false, false);
                this.renderSidebar();
                this.renderThreadList();
                if (this.activeKey) this.renderReader();
                this.refreshCustomFolderUnreadCounts().catch(() => {});
            },

            async refreshCustomFolderUnreadCounts(onlyEmail = '') {
                const targetAccs = onlyEmail
                    ? this.accounts.filter(a => a.email === onlyEmail)
                    : this.accounts;
                if (!targetAccs.length || !(this.meta.customFolders || []).length) return;
                let anyUpdated = false;
                for (const acc of targetAccs) {
                    const linkedFolders = (this.meta.customFolders || []).filter(cf => {
                        const gid = cf?.gmailLabelIds?.[acc.email];
                        return gid && gid !== '__pending__' && !cf._deleted;
                    });
                    await batchRun(linkedFolders, 6, async (cf) => {
                        try {
                            const gid = cf.gmailLabelIds[acc.email];
                            const det = await this.gmailReq(acc.email, `/labels/${encodeURIComponent(gid)}`);
                            const nextUnread = Number(det?.threadsUnread || 0);
                            cf.serverUnreadByAcc = cf.serverUnreadByAcc || {};
                            if (cf.serverUnreadByAcc[acc.email] !== nextUnread) {
                                cf.serverUnreadByAcc[acc.email] = nextUnread;
                                anyUpdated = true;
                            }
                        } catch (_) {}
                    });
                }
                if (anyUpdated) {
                    this.renderSidebar();
                }
            },

            async ensureGmailLabelForFolder(folderObj, email) {
                if (!folderObj || folderObj._deleted || (this.meta.deletedFolderIds || []).includes(folderObj.id)) return null;
                folderObj.gmailLabelIds = folderObj.gmailLabelIds || {};
                const existing = folderObj.gmailLabelIds[email];
                if (existing && existing !== '__pending__') return existing;
                try {
                    const created = await this.gmailReq(email, '/labels', {
                        method: 'POST',
                        body: JSON.stringify({
                            name: folderObj.name,
                            labelListVisibility: 'labelShow',
                            messageListVisibility: 'show'
                        })
                    });
                    if (created?.id) {
                        if (folderObj._deleted || (this.meta.deletedFolderIds || []).includes(folderObj.id)) {
                            this.gmailReq(email, `/labels/${encodeURIComponent(created.id)}`, { method: 'DELETE' }).catch(() => {});
                            return null;
                        }
                        folderObj.gmailLabelIds[email] = created.id;
                        this.saveMeta();
                        return created.id;
                    }
                } catch (_) {
                    try {
                        const list = await this.gmailReq(email, '/labels');
                        const match = (list.labels || []).find(l => l.name?.toLowerCase() === folderObj.name.toLowerCase());
                        if (match?.id) {
                            folderObj.gmailLabelIds[email] = match.id;
                            this.saveMeta();
                            return match.id;
                        }
                    } catch (_) {}
                }
                return null;
            },

            openNewFolderModal() {
                this.closeAllPopovers();
                document.getElementById('nfEditId').value = '';
                document.getElementById('nfName').value = '';
                document.getElementById('nfModalTitle').innerHTML = `<i class="ph-bold ph-folder-plus text-brand-600"></i> Create Custom Folder`;
                document.getElementById('nfSubmitBtn').textContent = 'Create Folder';
                this.nfSelectedColor = 'indigo';
                this.renderColorPicker();
                this.openModal('newFolderModal');
                setTimeout(() => document.getElementById('nfName').focus(), 50);
            },

            openEditFolderModal(folderId) {
                this.closeAllPopovers();
                const f = this.meta.customFolders.find(x => x.id === folderId);
                if (!f) return;
                document.getElementById('nfEditId').value = f.id;
                document.getElementById('nfName').value = f.name;
                document.getElementById('nfModalTitle').innerHTML = `<i class="ph-bold ph-pencil-simple text-brand-600"></i> Edit Custom Folder`;
                document.getElementById('nfSubmitBtn').textContent = 'Save Changes';
                this.nfSelectedColor = f.color || 'indigo';
                this.renderColorPicker();
                this.openModal('newFolderModal');
                setTimeout(() => document.getElementById('nfName').focus(), 50);
            },

            setCustomFolderColor(folderId, colorId) {
                const f = this.meta.customFolders.find(x => x.id === folderId);
                if (!f) return;
                f.color = colorId;
                this.saveMeta();
                this.closeAllPopovers();
                this.renderAll();
                this.toast(`Updated "${f.name}" color`);
            },

            openFolderAccountsModal(folderId) {
                this.closeAllPopovers();
                this._activeFolderAccountsId = folderId;
                const f = this.meta.customFolders.find(x => x.id === folderId);
                if (!f) return;
                document.getElementById('faModalTitle').innerHTML = `<i class="ph-bold ph-user-circle-plus text-brand-600"></i> Accounts for "${esc(f.name)}"`;
                this.renderFolderAccountsList();
                this.openModal('folderAccountsModal');
            },

            renderFolderAccountsList() {
                const f = this.meta.customFolders.find(x => x.id === this._activeFolderAccountsId);
                const listEl = document.getElementById('faAccountsList');
                if (!f || !listEl) return;
                f.gmailLabelIds = f.gmailLabelIds || {};
                if (!this.accounts.length) {
                    listEl.innerHTML = `<div class="text-slate-400 py-4 text-center">No accounts connected yet.</div>`;
                    return;
                }
                listEl.innerHTML = this.accounts.map((acc, idx) => {
                    const linked = Boolean(f.gmailLabelIds[acc.email]);
                    return `
                        <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2">
                            <div class="flex items-center gap-2 min-w-0">
                                ${renderAvatar(acc.photoURL, acc.displayName, acc.email, PALETTE[idx % PALETTE.length], 'w-7 h-7', 'rounded-full')}
                                <div class="min-w-0">
                                    <div class="font-semibold truncate">${esc(acc.displayName)}</div>
                                    <div class="text-[10px] text-slate-400 truncate">${esc(acc.email)}</div>
                                </div>
                            </div>
                            ${linked
                                ? `<span class="px-2 py-0.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-semibold text-[11px] shrink-0">✓ Linked</span>`
                                : `<button type="button" onclick="app.linkAccountToCustomFolder('${esc(f.id)}','${esc(acc.email)}')" class="px-2.5 py-1 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold text-[11px] shrink-0">+ Add Account</button>`}
                        </div>
                    `;
                }).join('');
            },

            async linkAccountToCustomFolder(folderId, email) {
                const f = this.meta.customFolders.find(x => x.id === folderId);
                if (!f) return;
                f.gmailLabelIds = f.gmailLabelIds || {};
                f.gmailLabelIds[email] = f.gmailLabelIds[email] || '__pending__';
                this.renderFolderAccountsList();
                this.renderSidebar();
                this.toast(`Linking "${f.name}" to ${email}…`);
                delete f.gmailLabelIds[email];
                const gid = await this.ensureGmailLabelForFolder(f, email);
                this.saveMeta();
                this.renderFolderAccountsList();
                this.renderSidebar();
                this.toast(gid ? `Linked "${f.name}" to ${email}` : `Saved "${f.name}" for ${email}`);
            },

            renderColorPicker() {
                const el = document.getElementById('nfColorPicker');
                if (!el) return;
                el.innerHTML = FOLDER_COLORS.map(c => `
                    <button type="button" onclick="app.pickFolderColor('${c.id}')" data-fcol="${c.id}" class="fcol-btn w-6 h-6 rounded-full ${c.dot} ${this.nfSelectedColor === c.id ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-white' : 'opacity-60'}"></button>
                `).join('');
            },

            pickFolderColor(cid) {
                this.nfSelectedColor = cid;
                this.renderColorPicker();
            },

            async createCustomFolderSubmit(e) {
                e.preventDefault();
                const editId = document.getElementById('nfEditId').value;
                const name = document.getElementById('nfName').value.trim();
                if (!name) return;

                if (editId) {
                    const existing = this.meta.customFolders.find(f => f.id === editId);
                    if (!existing) return;
                    if (this.meta.customFolders.some(f => f.id !== editId && f.name.toLowerCase() === name.toLowerCase())) {
                        this.toast('Another folder already uses this name');
                        return;
                    }
                    const oldName = existing.name;
                    existing.name = name;
                    existing.color = this.nfSelectedColor;
                    this.closeModal('newFolderModal');
                    this.saveMeta();
                    this.renderSidebar();
                    this.renderThreadList();
                    if (this.activeKey) this.renderReader();
                    this.toast(`Updated folder "${name}"`);
                    if (oldName !== name && existing.gmailLabelIds) {
                        Promise.all(Object.entries(existing.gmailLabelIds).map(([accEmail, lblId]) =>
                            (lblId && lblId !== '__pending__')
                                ? this.gmailReq(accEmail, `/labels/${lblId}`, { method: 'PATCH', body: JSON.stringify({ name }) }).catch(() => {})
                                : Promise.resolve()
                        ));
                    }
                    return;
                }

                const targetAccsForFolder = this.getTargetAccounts();
                const duplicateInScope = this.getScopedCustomFolders().some(f => f.name.toLowerCase() === name.toLowerCase());
                if (duplicateInScope) {
                    this.toast('Folder already exists in this account');
                    return;
                }
                const existingSameName = this.meta.customFolders.find(f => f.name.toLowerCase() === name.toLowerCase());
                const folderObj = existingSameName || { id: 'cf_' + Date.now(), name, color: this.nfSelectedColor, gmailLabelIds: {} };
                folderObj.color = this.nfSelectedColor;
                folderObj.gmailLabelIds = folderObj.gmailLabelIds || {};
                targetAccsForFolder.forEach(acc => {
                    if (!folderObj.gmailLabelIds[acc.email]) folderObj.gmailLabelIds[acc.email] = '__pending__';
                });
                if (!existingSameName) this.meta.customFolders.push(folderObj);

                this.closeModal('newFolderModal');
                this.saveMeta();
                this.renderSidebar();
                this.renderScopeDropdownInSearch();
                this.toast(`Created folder "${name}"`);

                // Un-tombstone if user intentionally creates a brand-new folder with the same name
                if (this._recentlyDeletedFolderNames) {
                    this._recentlyDeletedFolderNames.delete(name.toLowerCase());
                }
                Promise.all(targetAccsForFolder.map(async (acc) => {
                    if (folderObj._deleted || (this.meta.deletedFolderIds || []).includes(folderObj.id)) return;
                    if (folderObj.gmailLabelIds[acc.email] === '__pending__') delete folderObj.gmailLabelIds[acc.email];
                    await this.ensureGmailLabelForFolder(folderObj, acc.email);
                })).then(() => {
                    if (folderObj._deleted || (this.meta.deletedFolderIds || []).includes(folderObj.id)) return;
                    this.saveMeta();
                    this.renderSidebar();
                });
            },

            getOrderedSystemFolders() {
                const defaultIds = SYSTEM_FOLDERS.map(f => f.id);
                const savedOrder = Array.isArray(this.meta.folderOrder) ? this.meta.folderOrder : [];
                const fullOrder = savedOrder.filter(id => defaultIds.includes(id));
                defaultIds.forEach(id => {
                    if (!fullOrder.includes(id)) {
                        if (id === 'archived') {
                            const allIdx = fullOrder.indexOf('allmail');
                            if (allIdx >= 0) fullOrder.splice(allIdx, 0, 'archived');
                            else fullOrder.push('archived');
                        } else if (id === 'scheduled') {
                            const spamIdx = fullOrder.indexOf('spam');
                            if (spamIdx >= 0) fullOrder.splice(spamIdx, 0, 'scheduled');
                            else fullOrder.push('scheduled');
                        } else {
                            fullOrder.push(id);
                        }
                    }
                });
                return fullOrder.map(id => SYSTEM_FOLDERS.find(f => f.id === id)).filter(Boolean);
            },

            moveSystemFolder(folderId, direction) {
                const ordered = this.getOrderedSystemFolders().map(f => f.id);
                const idx = ordered.indexOf(folderId);
                const targetIdx = idx + direction;
                if (idx < 0 || targetIdx < 0 || targetIdx >= ordered.length) return;
                [ordered[idx], ordered[targetIdx]] = [ordered[targetIdx], ordered[idx]];
                this.meta.folderOrder = ordered;
                this.saveMeta();
                this.renderSidebar();
            },

            deleteCustomFolder(folderId) {
                const f = this.meta.customFolders.find(x => x.id === folderId);
                if (!f) return;
                this.confirm(`Delete Folder "${f.name}"?`, `Conversations inside "${f.name}" will NOT be deleted — any mail moved out of Inbox into "${f.name}" will return safely to Inbox.`, async () => {
                    f._deleted = true;
                    const folderNameLow = (f.name || '').trim().toLowerCase();
                    const savedLabelEntries = Object.entries(f.gmailLabelIds || {});

                    if (!this._recentlyDeletedFolderNames) this._recentlyDeletedFolderNames = new Map();
                    if (folderNameLow) this._recentlyDeletedFolderNames.set(folderNameLow, Date.now() + 120000);

                    const delSet = new Set(this.meta.deletedFolderIds || []);
                    delSet.add(folderId);
                    savedLabelEntries.forEach(([accEm, gid]) => {
                        if (gid && gid !== '__pending__') {
                            delSet.add('cf_' + accEm.replace(/[^a-z0-9]/gi, '_') + '_' + gid.replace(/[^a-z0-9]/gi, ''));
                        }
                    });
                    this.meta.deletedFolderIds = [...delSet].slice(-300);

                    const affectedKeys = Object.entries(this.meta.threadFolders || {})
                        .filter(([, arr]) => Array.isArray(arr) && arr.includes(folderId))
                        .map(([ck]) => ck);

                    this.meta.customFolders = (this.meta.customFolders || []).filter(x => x.id !== folderId);
                    affectedKeys.forEach(ck => {
                        this.suppressFolderLabel(ck, folderId, 120000);
                        const rem = (this.meta.threadFolders[ck] || []).filter(id => id !== folderId);
                        this.meta.threadFolders[ck] = rem;
                        const th = this.threadCache.get(ck);
                        if (th) {
                            const gid = savedLabelEntries.find(([em]) => em === th.accountEmail)?.[1];
                            if (gid && gid !== '__pending__') {
                                th.labelIds = (th.labelIds || []).filter(l => l !== gid);
                            }
                            if (rem.length === 0) {
                                const lbls = th.labelIds || [];
                                if (!lbls.includes('INBOX') && !lbls.includes('TRASH') && !lbls.includes('SPAM') && !lbls.includes('DRAFT')) {
                                    th.labelIds = [...lbls, 'INBOX'];
                                    this.replaceThreadEverywhere(th);
                                    this.gmailReq(th.accountEmail, `/threads/${th.id}/modify`, {
                                        method: 'POST',
                                        body: JSON.stringify({ addLabelIds: ['INBOX'], ...(gid && gid !== '__pending__' ? { removeLabelIds: [gid] } : {}) })
                                    }).catch(() => {});
                                }
                            }
                        }
                    });

                    // Permanently delete the matching Gmail user label on linked accounts so Gmail never re-imports it!
                    Promise.all(this.accounts.map(async (acc) => {
                        try {
                            const knownId = f.gmailLabelIds?.[acc.email];
                            if (knownId && knownId !== '__pending__') {
                                await this.gmailReq(acc.email, `/labels/${encodeURIComponent(knownId)}`, { method: 'DELETE' }).catch(() => {});
                            } else if (knownId === '__pending__' && folderNameLow) {
                                const list = await this.gmailReq(acc.email, '/labels').catch(() => null);
                                const match = (list?.labels || []).find(l => l.type === 'user' && l.name?.toLowerCase() === folderNameLow);
                                if (match?.id) {
                                    await this.gmailReq(acc.email, `/labels/${encodeURIComponent(match.id)}`, { method: 'DELETE' }).catch(() => {});
                                }
                            }
                        } catch (_) {}
                    }));

                    ['ALL', ...this.accounts.map(a => a.email)].forEach(sc => {
                        this.completedViews.delete(this.getViewCacheKey(sc, folderId, 'ALL', ''));
                        this.completedViews.delete(this.getViewCacheKey(sc, 'inbox', 'ALL', ''));
                        this.completedViews.delete(this.getViewCacheKey(sc, 'allmail', 'ALL', ''));
                    });
                    if (this.currentFolder === folderId) this.currentFolder = 'inbox';
                    this.saveMeta(true);
                    this.renderAll();
                    await this.loadCurrentMailbox(true);
                });
            },

            removeThreadFromSessionViews(ck, filterFn = null) {
                this.viewMap.forEach((arr, vk) => {
                    if (!filterFn || filterFn(vk)) {
                        this.viewMap.set(vk, arr.filter(x => x.compositeKey !== ck));
                    }
                });
                this.folderCache.forEach((keys, vk) => {
                    if (!filterFn || filterFn(vk)) {
                        this.folderCache.set(vk, keys.filter(k => k !== ck));
                    }
                });
            },

            upsertThreadIntoViewCache(vk, threadObj) {
                if (!vk || !threadObj?.compositeKey) return;
                if (this.viewMap.has(vk)) {
                    const next = [threadObj, ...this.viewMap.get(vk).filter(x => x.compositeKey !== threadObj.compositeKey)]
                        .sort((a, b) => b.lastDate - a.lastDate);
                    this.viewMap.set(vk, next);
                    this.folderCache.set(vk, next.map(x => x.compositeKey));
                }
            },

            async assignThreadToCustomFolder(compositeKey, folderId, skipInbox = false, silent = false) {
                const t = this.threads.find(x => x.compositeKey === compositeKey) || this.threadCache.get(compositeKey);
                const folder = this.meta.customFolders.find(f => f.id === folderId);
                if (!t || !folder) return;

                this._suppressedFolderTags?.delete(`${compositeKey}::${folderId}`);
                folder.gmailLabelIds = folder.gmailLabelIds || {};
                if (!folder.gmailLabelIds[t.accountEmail]) {
                    folder.gmailLabelIds[t.accountEmail] = '__pending__';
                }

                const cur = new Set(this.getThreadCustomFolderIds(t));
                cur.add(folderId);
                this.meta.threadFolders[compositeKey] = [...cur];

                const knownGid = folder.gmailLabelIds[t.accountEmail];
                if (knownGid && knownGid !== '__pending__' && !(t.labelIds || []).includes(knownGid)) {
                    t.labelIds = [...(t.labelIds || []), knownGid];
                }

                ['ALL', t.accountEmail].forEach(sc => {
                    const folderVk = this.getViewCacheKey(sc, folderId, 'ALL', '');
                    if (this.viewMap.has(folderVk)) {
                        this.upsertThreadIntoViewCache(folderVk, t);
                    } else {
                        this.completedViews.delete(folderVk);
                    }
                    this.upsertThreadIntoViewCache(this.getViewCacheKey(sc, 'allmail', 'ALL', ''), t);
                });

                if (skipInbox) {
                    delete t._archivedLocally;
                    if (Array.isArray(this.meta.archivedIds) && this.meta.archivedIds.includes(compositeKey)) {
                        this.meta.archivedIds = this.meta.archivedIds.filter(k => k !== compositeKey);
                    }
                    t.labelIds = (t.labelIds || []).filter(l => l !== 'INBOX');
                    this.removeThreadFromSessionViews(compositeKey, vk => vk.includes('::inbox::') || vk.includes('::archived::'));
                    if ((this.currentFolder === 'inbox' || this.currentFolder === 'archived') && !this.searchQuery) {
                        this.threads = this.threads.filter(x => x.compositeKey !== compositeKey);
                        if (this.activeKey === compositeKey) this.activeKey = null;
                    }
                } else {
                    this.replaceThreadEverywhere(t);
                }

                this.saveMeta(true);
                if (!silent) {
                    this.closeAllPopovers();
                    this.updateSplitPaneLayout();
                    this.renderSidebar();
                    this.renderThreadList();
                    if (this.activeKey) this.renderReader();
                    this.toast(skipInbox
                        ? `Moved from Inbox to "${folder.name}"`
                        : `Tagged with "${folder.name}" (Kept in Inbox)`);
                }

                (async () => {
                    const existingLbl = folder.gmailLabelIds?.[t.accountEmail];
                    const labelId = (existingLbl && existingLbl !== '__pending__')
                        ? existingLbl
                        : await this.ensureGmailLabelForFolder(folder, t.accountEmail);
                    if (labelId && !(t.labelIds || []).includes(labelId)) {
                        t.labelIds = [...(t.labelIds || []), labelId];
                    }
                    const addLabelIds = labelId ? [labelId] : [];
                    const removeLabelIds = skipInbox ? ['INBOX'] : [];
                    if (addLabelIds.length || removeLabelIds.length) {
                        await this.gmailReq(t.accountEmail, `/threads/${t.id}/modify`, {
                            method: 'POST',
                            body: JSON.stringify({ addLabelIds, removeLabelIds })
                        }).catch(() => {});
                    }
                })();
            },

            async restoreThreadToInboxKeepFolders(compositeKey) {
                const t = this.threads.find(x => x.compositeKey === compositeKey) || this.threadCache.get(compositeKey);
                if (!t) return;
                const lastMsgId = t.messages?.[t.messages.length - 1]?.id || t.id;
                this.meta.manualInboxMsgIds = this.meta.manualInboxMsgIds || {};
                this.meta.manualInboxMsgIds[compositeKey] = lastMsgId;
                delete t._archivedLocally;
                if (Array.isArray(this.meta.archivedIds) && this.meta.archivedIds.includes(compositeKey)) {
                    this.meta.archivedIds = this.meta.archivedIds.filter(k => k !== compositeKey);
                    this.saveMeta(true);
                }
                this.removeThreadFromSessionViews(compositeKey, vk => vk.includes('::archived::'));
                if (!(t.labelIds || []).includes('INBOX')) {
                    t.labelIds = [...(t.labelIds || []), 'INBOX'];
                }
                ['ALL', t.accountEmail].forEach(sc => {
                    ['ALL', t.category || 'PRIMARY'].forEach(cat => {
                        const inboxVk = this.getViewCacheKey(sc, 'inbox', cat, '');
                        if (this.viewMap.has(inboxVk)) this.upsertThreadIntoViewCache(inboxVk, t);
                        else this.completedViews.delete(inboxVk);
                    });
                });
                this.replaceThreadEverywhere(t);
                this.closeAllPopovers();
                this.renderSidebar();
                this.renderThreadList();
                if (this.activeKey) this.renderReader();
                this.toast('Also added back to Inbox (folder tag kept)');
                await this.gmailReq(t.accountEmail, `/threads/${t.id}/modify`, {
                    method: 'POST',
                    body: JSON.stringify({ addLabelIds: ['INBOX'] })
                }).catch(() => {});
            },

            async removeThreadFromCustomFolder(compositeKey, folderId, silent = false) {
                const t = this.threads.find(x => x.compositeKey === compositeKey) || this.threadCache.get(compositeKey);
                const folder = this.meta.customFolders.find(f => f.id === folderId);
                this.suppressFolderLabel(compositeKey, folderId, 45000);

                const remainingFolders = (this.getThreadCustomFolderIds(t || { compositeKey })).filter(id => id !== folderId);
                this.meta.threadFolders[compositeKey] = remainingFolders;
                this.removeThreadFromSessionViews(compositeKey, vk => vk.includes(`::${folderId}::`));

                const gid = folder?.gmailLabelIds?.[t?.accountEmail];
                if (t && gid && gid !== '__pending__') {
                    t.labelIds = (t.labelIds || []).filter(l => l !== gid);
                    (t.messages || []).forEach(m => {
                        m.labelIds = (m.labelIds || []).filter(l => l !== gid);
                    });
                }

                // Anti-Vanish Protection: if mail was moved out of Inbox and has no remaining custom folders, return it safely to Inbox!
                let restoredToInbox = false;
                if (t) {
                    const lbls = t.labelIds || [];
                    const inTrashSpamDraft = Boolean(t.inTrash || t.inSpam || t.isDraft || lbls.includes('TRASH') || lbls.includes('SPAM') || lbls.includes('DRAFT'));
                    if (!lbls.includes('INBOX') && !inTrashSpamDraft && remainingFolders.length === 0) {
                        restoredToInbox = true;
                        t.labelIds = [...lbls, 'INBOX'];
                        ['ALL', t.accountEmail].forEach(sc => {
                            ['ALL', t.category || 'PRIMARY'].forEach(cat => {
                                const inboxVk = this.getViewCacheKey(sc, 'inbox', cat, '');
                                if (this.viewMap.has(inboxVk)) this.upsertThreadIntoViewCache(inboxVk, t);
                                else this.completedViews.delete(inboxVk);
                            });
                            const allVk = this.getViewCacheKey(sc, 'allmail', 'ALL', '');
                            if (this.viewMap.has(allVk)) this.upsertThreadIntoViewCache(allVk, t);
                            else this.completedViews.delete(allVk);
                        });
                    } else if (!inTrashSpamDraft) {
                        ['ALL', t.accountEmail].forEach(sc => {
                            const allVk = this.getViewCacheKey(sc, 'allmail', 'ALL', '');
                            if (this.viewMap.has(allVk)) this.upsertThreadIntoViewCache(allVk, t);
                        });
                    }
                    this.replaceThreadEverywhere(t);
                }

                if (this.currentFolder === folderId && !this.searchQuery) {
                    this.threads = this.threads.filter(x => x.compositeKey !== compositeKey);
                    if (this.activeKey === compositeKey) this.activeKey = null;
                }

                this.saveMeta(true);
                if (!silent) {
                    this.closeAllPopovers();
                    this.updateSplitPaneLayout();
                    this.renderSidebar();
                    this.renderThreadList();
                    if (this.activeKey) this.renderReader();
                    this.toast(restoredToInbox
                        ? `Removed "${folder?.name || 'folder'}" tag — mail returned to Inbox`
                        : `Removed "${folder?.name || 'folder'}" tag`);
                }

                if (t) {
                    const removeLabelIds = (gid && gid !== '__pending__') ? [gid] : [];
                    const addLabelIds = restoredToInbox ? ['INBOX'] : [];
                    if (removeLabelIds.length || addLabelIds.length) {
                        this.gmailReq(t.accountEmail, `/threads/${t.id}/modify`, {
                            method: 'POST',
                            body: JSON.stringify({ addLabelIds, removeLabelIds })
                        }).catch(() => {});
                    }
                }
            },

            async setThreadCategory(compositeKey, catId) {
                const t = this.threads.find(x => x.compositeKey === compositeKey) || this.threadCache.get(compositeKey);
                if (!t) return;
                this.meta.threadCategories[compositeKey] = catId;
                t.category = catId;
                const catMeta = CATEGORIES.find(c => c.id === catId);
                CATEGORIES.forEach(c => {
                    if (c.id !== 'ALL') {
                        ['ALL', t.accountEmail].forEach(sc => this.completedViews.delete(this.getViewCacheKey(sc, 'inbox', c.id, '')));
                    }
                });
                this.closeAllPopovers();
                this.saveMeta();
                this.renderThreadList();
                if (this.activeKey === compositeKey) this.renderReader();
                this.toast(`Categorized under ${catMeta?.name || catId}`);

                if (catMeta?.gmailLabel) {
                    const otherLabels = CATEGORIES.map(c => c.gmailLabel).filter(l => l && l !== catMeta.gmailLabel);
                    this.gmailReq(t.accountEmail, `/threads/${t.id}/modify`, {
                        method: 'POST',
                        body: JSON.stringify({ addLabelIds: [catMeta.gmailLabel], removeLabelIds: otherLabels })
                    }).catch(() => {});
                }
            },

            populateFilterFolderDropdown() {
                const sel = document.getElementById('frFolderSelect');
                if (!sel) return;
                sel.innerHTML = [
                    `<option value="">-- Do not move to folder --</option>`,
                    ...this.getScopedCustomFolders().map(f => `<option value="${esc(f.id)}">Folder: ${esc(f.name)}</option>`),
                    `<option value="__NEW__">+ Create new folder inline...</option>`
                ].join('');
                document.getElementById('frQuickFolderWrap')?.classList.add('hidden');
            },

            syncFilterEditModeUI() {
                const isEditing = Boolean(this.editingFilterRuleId);
                document.getElementById('frEditModeBanner')?.classList.toggle('hidden', !isEditing);
                document.getElementById('frCancelEditBtn')?.classList.toggle('hidden', !isEditing);
                const subBtn = document.getElementById('frSubmitBtn');
                if (subBtn) subBtn.textContent = isEditing ? 'Update Filter Rule' : 'Create & Save Filter';
            },

            openFilterModal(prefill = {}) {
                this.closeAllPopovers();
                this.editingFilterRuleId = null;
                this.syncFilterEditModeUI();
                this.populateFilterFolderDropdown();
                this.setRecipientFieldValue('frFrom', prefill.from || '');
                this.setRecipientFieldValue('frTo', prefill.to || '');
                document.getElementById('frSubject').value = prefill.subject || '';
                document.getElementById('frHas').value = prefill.has || '';
                document.getElementById('frNot').value = prefill.not || '';
                document.getElementById('frHasAtt').checked = Boolean(prefill.hasAtt);
                document.getElementById('frCategorySelect').value = '';
                document.getElementById('frSkipInbox').checked = false;
                document.getElementById('frStar').checked = false;
                document.getElementById('frMarkRead').checked = false;
                document.getElementById('frImportant').checked = false;
                this.renderActiveFiltersList();
                this.openModal('filterModal');
            },

            editFilterRule(id) {
                const r = (this.meta.filterRules || []).find(x => x.id === id);
                if (!r) return;
                this.editingFilterRuleId = r.id;
                this.populateFilterFolderDropdown();
                const folderSel = document.getElementById('frFolderSelect');
                if (r.folderId && folderSel && ![...folderSel.options].some(o => o.value === r.folderId)) {
                    const fObj = (this.meta.customFolders || []).find(f => f.id === r.folderId);
                    if (fObj) {
                        const opt = document.createElement('option');
                        opt.value = fObj.id;
                        opt.textContent = `Folder: ${fObj.name}`;
                        folderSel.insertBefore(opt, folderSel.lastElementChild);
                    }
                }
                this.setRecipientFieldValue('frFrom', r.from || '');
                this.setRecipientFieldValue('frTo', r.to || '');
                document.getElementById('frSubject').value = r.subject || '';
                document.getElementById('frHas').value = r.has || '';
                document.getElementById('frNot').value = r.not || '';
                document.getElementById('frHasAtt').checked = Boolean(r.hasAtt);
                if (folderSel) folderSel.value = r.folderId || '';
                document.getElementById('frQuickFolderWrap')?.classList.add('hidden');
                document.getElementById('frCategorySelect').value = r.category || '';
                document.getElementById('frSkipInbox').checked = Boolean(r.skipInbox);
                document.getElementById('frStar').checked = Boolean(r.star);
                document.getElementById('frMarkRead').checked = Boolean(r.markRead);
                document.getElementById('frImportant').checked = Boolean(r.important);
                this.syncFilterEditModeUI();
                this.renderActiveFiltersList();
                document.getElementById('filterModalScrollBody')?.scrollTo({ top: 0, behavior: 'smooth' });
            },

            cancelEditFilterRule() {
                this.editingFilterRuleId = null;
                this.syncFilterEditModeUI();
                this.populateFilterFolderDropdown();
                this.setRecipientFieldValue('frFrom', '');
                this.setRecipientFieldValue('frTo', '');
                document.getElementById('frSubject').value = '';
                document.getElementById('frHas').value = '';
                document.getElementById('frNot').value = '';
                document.getElementById('frHasAtt').checked = false;
                document.getElementById('frCategorySelect').value = '';
                document.getElementById('frSkipInbox').checked = false;
                document.getElementById('frStar').checked = false;
                document.getElementById('frMarkRead').checked = false;
                document.getElementById('frImportant').checked = false;
                this.renderActiveFiltersList();
            },

            openFilterModalFromSearch() {
                this.openFilterModal({
                    from: this.getRecipientFieldValue('asFrom'),
                    to: this.getRecipientFieldValue('asTo'),
                    subject: document.getElementById('asSubject').value.trim(),
                    has: document.getElementById('asHas').value.trim(),
                    not: document.getElementById('asNot').value.trim(),
                    hasAtt: document.getElementById('asAtt').checked
                });
            },

            onFilterFolderSelectChange(val) {
                document.getElementById('frQuickFolderWrap')?.classList.toggle('hidden', val !== '__NEW__');
                const skipCb = document.getElementById('frSkipInbox');
                if (skipCb && val) {
                    skipCb.checked = true;
                }
            },

            openFilterFromActiveThread() {
                const t = this.threads.find(x => x.compositeKey === this.activeKey) || this.threadCache.get(this.activeKey);
                if (!t) return;
                const last = t.messages[t.messages.length - 1];
                this.openFilterModal({ from: last?.senderEmail || '' });
            },

            parseRuleAddressTokens(raw) {
                if (!raw) return [];
                const chunks = String(raw).split(/[,;]+|\s+or\s+/i).map(s => s.trim()).filter(Boolean);
                const tokens = [];
                const groups = this.meta?.contactGroups || [];
                const contacts = this.meta?.contacts || [];
                chunks.forEach(ch => {
                    const cleanRaw = ch.replace(/^group:/i, '').trim().toLowerCase();
                    const matchedGrp = groups.find(g => g?.name?.toLowerCase() === cleanRaw);
                    if (matchedGrp) {
                        contacts.forEach(c => {
                            if (c?.email && Array.isArray(c.groups) && c.groups.includes(matchedGrp.id)) {
                                tokens.push(c.email.toLowerCase().trim());
                            }
                        });
                        return;
                    }
                    const extracted = extractEmailsFromHeader(ch);
                    if (extracted.length > 0) {
                        extracted.forEach(ex => {
                            if (ex.email) tokens.push(ex.email.toLowerCase().trim());
                            else if (ex.name) tokens.push(ex.name.toLowerCase().trim());
                        });
                    } else {
                        const clean = ch.replace(/[<>"']/g, '').toLowerCase().trim();
                        if (clean) tokens.push(clean);
                    }
                });
                return [...new Set(tokens)];
            },

            threadMatchesRule(t, r) {
                if (!t || !r) return false;
                const msgs = Array.isArray(t.messages) ? t.messages : [];
                const haySender = msgs.map(m => `${m.senderName || ''} ${m.senderEmail || ''}`).join(' ').toLowerCase();
                const hayTo = msgs.map(m => `${m.to || ''} ${m.cc || ''} ${m.bcc || ''}`).join(' ').toLowerCase();
                const haySub = `${t.subject || ''} ${msgs.map(m => m.subject || '').join(' ')}`.toLowerCase();
                const hayAll = `${haySub} ${t.snippet || ''} ${haySender} ${msgs.map(m => m.snippet || m.plainBodyText || '').join(' ')}`.toLowerCase();

                const fromList = this.parseRuleAddressTokens(r.from);
                const toList = this.parseRuleAddressTokens(r.to);

                if (fromList.length && !fromList.some(addr => haySender.includes(addr))) return false;
                if (toList.length && !toList.some(addr => hayTo.includes(addr))) return false;
                if (r.subject && !haySub.includes(r.subject.toLowerCase().trim())) return false;
                if (r.has && !r.has.toLowerCase().split(/\s+/).filter(Boolean).every(w => hayAll.includes(w))) return false;
                if (r.not && r.not.toLowerCase().split(/\s+/).filter(Boolean).some(w => hayAll.includes(w))) return false;
                if (r.hasAtt && !t.hasAttachment) return false;
                return true;
            },

            buildRuleGmailQuery(r) {
                const q = [];
                const fmtMulti = (op, raw) => {
                    const list = this.parseRuleAddressTokens(raw);
                    if (!list.length) return '';
                    return list.length === 1 ? `${op}:(${list[0]})` : `${op}:(${list.join(' OR ')})`;
                };
                if (r.from) q.push(fmtMulti('from', r.from));
                if (r.to) q.push(fmtMulti('to', r.to));
                if (r.subject) q.push(`subject:(${r.subject})`);
                if (r.has) q.push(r.has);
                if (r.not) r.not.split(/\s+/).filter(Boolean).forEach(w => q.push(`-${w}`));
                if (r.hasAtt) q.push('has:attachment');
                return q.join(' ');
            },

            applyRuleMutationsLocally(t, r) {
                if (!t || !r) return { mutated: false, skippedInbox: false, addLabelIds: [], removeLabelIds: [], folderToEnsure: null };
                const ck = t.compositeKey;
                const addLabelIds = [];
                const removeLabelIds = [];
                let mutated = false;
                let skippedInbox = false;
                let folderToEnsure = null;
                const wasAlreadyInTargetFolder = Boolean(r.folderId && this.getThreadCustomFolderIds(t).includes(r.folderId));
                const wasInInboxBeforeRule = (t.labelIds || []).includes('INBOX');

                if (r.folderId) {
                    this._suppressedFolderTags?.delete(`${ck}::${r.folderId}`);
                    const cur = new Set(this.getThreadCustomFolderIds(t));
                    if (!cur.has(r.folderId)) mutated = true;
                    cur.add(r.folderId);
                    this.meta.threadFolders[ck] = [...cur];
                    const fObj = this.meta.customFolders.find(f => f.id === r.folderId);
                    if (fObj) {
                        const knownGid = fObj.gmailLabelIds?.[t.accountEmail];
                        if (knownGid && knownGid !== '__pending__') {
                            addLabelIds.push(knownGid);
                            if (!(t.labelIds || []).includes(knownGid)) {
                                t.labelIds = [...(t.labelIds || []), knownGid];
                                mutated = true;
                            }
                        } else {
                            folderToEnsure = fObj;
                        }
                    }
                }

                if (r.category) {
                    this.meta.threadCategories[ck] = r.category;
                    t.category = r.category;
                    const cMeta = CATEGORIES.find(c => c.id === r.category);
                    if (cMeta?.gmailLabel) {
                        addLabelIds.push(cMeta.gmailLabel);
                        if (!(t.labelIds || []).includes(cMeta.gmailLabel)) {
                            t.labelIds = [...(t.labelIds || []), cMeta.gmailLabel];
                        }
                    }
                    mutated = true;
                }

                if (r.star) {
                    t.starred = true;
                    addLabelIds.push('STARRED');
                    if (!(t.labelIds || []).includes('STARRED')) t.labelIds = [...(t.labelIds || []), 'STARRED'];
                    mutated = true;
                }
                if (r.important) {
                    t.important = true;
                    addLabelIds.push('IMPORTANT');
                    if (!(t.labelIds || []).includes('IMPORTANT')) t.labelIds = [...(t.labelIds || []), 'IMPORTANT'];
                    mutated = true;
                }
                if (r.markRead) {
                    if (t.unread && (t.labelIds || []).includes('INBOX')) {
                        const acc = this.accounts.find(a => a.email === t.accountEmail);
                        if (acc && acc.unread > 0) acc.unread--;
                    }
                    t.unread = false;
                    removeLabelIds.push('UNREAD');
                    t.labelIds = (t.labelIds || []).filter(l => l !== 'UNREAD');
                    (t.messages || []).forEach(m => { m.labelIds = (m.labelIds || []).filter(l => l !== 'UNREAD'); });
                    mutated = true;
                }

                if (r.skipInbox) {
                    const hadInbox = (t.labelIds || []).includes('INBOX');
                    removeLabelIds.push('INBOX');
                    if (hadInbox) {
                        skippedInbox = true;
                        mutated = true;
                        if (t.unread) {
                            const acc = this.accounts.find(a => a.email === t.accountEmail);
                            if (acc && acc.unread > 0) acc.unread--;
                        }
                    }
                    t.labelIds = (t.labelIds || []).filter(l => l !== 'INBOX');
                    (t.messages || []).forEach(m => { m.labelIds = (m.labelIds || []).filter(l => l !== 'INBOX'); });

                    if (r.folderId) {
                        delete t._archivedLocally;
                        if (Array.isArray(this.meta.archivedIds) && this.meta.archivedIds.includes(ck)) {
                            this.meta.archivedIds = this.meta.archivedIds.filter(k => k !== ck);
                        }
                        this.removeThreadFromSessionViews(ck, vk => vk.includes('::inbox::') || vk.includes('::archived::'));
                    } else {
                        t._archivedLocally = true;
                        const archSet = new Set(this.meta.archivedIds || []);
                        archSet.add(ck);
                        this.meta.archivedIds = [...archSet].slice(-1000);
                        this.removeThreadFromSessionViews(ck, vk => vk.includes('::inbox::'));
                    }
                    if (this.currentFolder === 'inbox' && !this.searchQuery && this.activeKey !== ck) {
                        this.threads = this.threads.filter(x => x.compositeKey !== ck);
                    }
                }

                if (r.folderId) {
                    const fObj = this.meta.customFolders.find(f => f.id === r.folderId);
                    if (fObj && t.unread && (!wasAlreadyInTargetFolder || (wasInInboxBeforeRule && skippedInbox))) {
                        fObj.serverUnreadByAcc = fObj.serverUnreadByAcc || {};
                        fObj.serverUnreadByAcc[t.accountEmail] = Number(fObj.serverUnreadByAcc[t.accountEmail] || 0) + 1;
                    }
                    ['ALL', t.accountEmail].forEach(sc => {
                        const fVk = this.getViewCacheKey(sc, r.folderId, 'ALL', '');
                        if (this.viewMap.has(fVk)) this.upsertThreadIntoViewCache(fVk, t);
                        else this.completedViews.delete(fVk);
                    });
                }

                this.threadCache.set(ck, t);
                return { mutated, skippedInbox, addLabelIds, removeLabelIds, folderToEnsure };
            },

            async applyRuleActionsToThread(t, r) {
                const { mutated, addLabelIds, removeLabelIds, folderToEnsure } = this.applyRuleMutationsLocally(t, r);
                if (folderToEnsure) {
                    const gid = await this.ensureGmailLabelForFolder(folderToEnsure, t.accountEmail);
                    if (gid) {
                        addLabelIds.push(gid);
                        if (!(t.labelIds || []).includes(gid)) {
                            t.labelIds = [...(t.labelIds || []), gid];
                        }
                    }
                }
                if (mutated) {
                    if (this._ruleMetaSaveTimer) clearTimeout(this._ruleMetaSaveTimer);
                    this._ruleMetaSaveTimer = setTimeout(() => this.saveMeta(true), 250);
                }
                if (addLabelIds.length || removeLabelIds.length) {
                    try {
                        await this.gmailReq(t.accountEmail, `/threads/${t.id}/modify`, {
                            method: 'POST',
                            body: JSON.stringify({ addLabelIds: [...new Set(addLabelIds)], removeLabelIds: [...new Set(removeLabelIds)] })
                        });
                    } catch (_) {}
                }
            },

            enforceFilterRulesOnInboxThread(t, { isCurrentlyOpen = false } = {}) {
                if (!t || t._isScheduled || !(t.labelIds || []).includes('INBOX')) return false;
                const rules = this.getScopedFilterRules(t.accountEmail);
                if (!rules.length) return false;

                const lastMsgId = t.messages?.[t.messages.length - 1]?.id || t.id;
                if (this.meta.manualInboxMsgIds?.[t.compositeKey] === lastMsgId) {
                    return false;
                }

                let anySkippedInbox = false;
                let anyMatched = false;
                for (const rule of rules) {
                    if (rule.applyToExisting === false && rule.createdAt && Number(t.lastDate || 0) < (Number(rule.createdAt) - 60000)) {
                        continue;
                    }
                    if (!this.threadMatchesRule(t, rule)) continue;
                    anyMatched = true;
                    const effRule = isCurrentlyOpen ? { ...rule, skipInbox: false } : rule;
                    const res = this.applyRuleMutationsLocally(t, effRule);
                    if (res.skippedInbox) anySkippedInbox = true;

                    // Sync label modification to Gmail asynchronously without blocking list rendering
                    (async () => {
                        const addIds = [...res.addLabelIds];
                        const remIds = [...res.removeLabelIds];
                        if (res.folderToEnsure) {
                            const gid = await this.ensureGmailLabelForFolder(res.folderToEnsure, t.accountEmail);
                            if (gid) {
                                addIds.push(gid);
                                if (!(t.labelIds || []).includes(gid)) t.labelIds = [...(t.labelIds || []), gid];
                            }
                        }
                        if (addIds.length || remIds.length) {
                            await this.gmailReq(t.accountEmail, `/threads/${t.id}/modify`, {
                                method: 'POST',
                                body: JSON.stringify({ addLabelIds: [...new Set(addIds)], removeLabelIds: [...new Set(remIds)] })
                            }).catch(() => {});
                        }
                    })();
                }

                if (anyMatched) {
                    if (this._ruleMetaSaveTimer) clearTimeout(this._ruleMetaSaveTimer);
                    this._ruleMetaSaveTimer = setTimeout(() => this.saveMeta(true), 250);
                }
                return anySkippedInbox;
            },

            enforceActiveFiltersAcrossLoadedThreads() {
                let anyMoved = false;
                this.threadCache.forEach((th) => {
                    if ((th.labelIds || []).includes('INBOX')) {
                        const skipped = this.enforceFilterRulesOnInboxThread(th, { isCurrentlyOpen: this.activeKey === th.compositeKey });
                        if (skipped) anyMoved = true;
                    }
                });
                if (anyMoved) {
                    this.updateDocTitle();
                    this.renderAccountControls();
                    this.renderSidebar();
                    this.renderThreadList();
                }
            },

            async saveFilterRule(e) {
                e.preventDefault();
                const from = this.getRecipientFieldValue('frFrom');
                const to = this.getRecipientFieldValue('frTo');
                const subject = document.getElementById('frSubject').value.trim();
                const has = document.getElementById('frHas').value.trim();
                const not = document.getElementById('frNot').value.trim();
                const hasAtt = document.getElementById('frHasAtt').checked;

                if (!from && !to && !subject && !has && !not && !hasAtt) {
                    this.toast('Specify at least one search criterion for the filter');
                    return;
                }

                let folderId = document.getElementById('frFolderSelect').value;
                if (folderId === '__NEW__') {
                    const nfName = document.getElementById('frNewFolderName').value.trim();
                    if (!nfName) { this.toast('Enter a name for the new folder'); return; }
                    const createdF = { id: 'cf_' + Date.now(), name: nfName, color: 'indigo', gmailLabelIds: {} };
                    this.meta.customFolders.push(createdF);
                    for (const acc of this.accounts) await this.ensureGmailLabelForFolder(createdF, acc.email);
                    folderId = createdF.id;
                }

                const applyNow = document.getElementById('frApplyNow').checked;
                const editIdx = this.editingFilterRuleId
                    ? (this.meta.filterRules || []).findIndex(x => x.id === this.editingFilterRuleId)
                    : -1;
                const wasEditing = editIdx >= 0;
                const prevRule = wasEditing ? this.meta.filterRules[editIdx] : null;

                const rule = {
                    id: prevRule ? prevRule.id : ('rule_' + Date.now()),
                    createdAt: prevRule?.createdAt || Date.now(),
                    updatedAt: Date.now(),
                    applyToExisting: Boolean(applyNow),
                    accountEmail: prevRule?.accountEmail || ((this.accountScope && this.accountScope !== 'ALL') ? this.accountScope : 'ALL'),
                    from, to, subject, has, not, hasAtt,
                    folderId,
                    category: document.getElementById('frCategorySelect').value,
                    skipInbox: document.getElementById('frSkipInbox').checked,
                    star: document.getElementById('frStar').checked,
                    markRead: document.getElementById('frMarkRead').checked,
                    important: document.getElementById('frImportant').checked
                };

                if (wasEditing) {
                    this.meta.filterRules[editIdx] = rule;
                } else {
                    this.meta.filterRules.unshift(rule);
                }
                this.editingFilterRuleId = null;
                this.syncFilterEditModeUI();
                this.saveMeta(true);
                this.renderActiveFiltersList();
                this.renderSidebar();
                this.closeModal('filterModal');

                if (!applyNow) {
                    this.toast(wasEditing ? 'Filter rule updated' : 'Filter rule saved for incoming mail');
                    return;
                }

                this.toast(wasEditing ? 'Filter updated — applying to matching conversations…' : 'Filter saved — applying to matching conversations…');
                (async () => {
                    let matchCount = 0;
                    const q = this.buildRuleGmailQuery(rule);
                    if (q) {
                        await Promise.all(this.getTargetAccounts().map(async (acc) => {
                            try {
                                const res = await this.gmailReq(acc.email, `/threads?maxResults=40&q=${encodeURIComponent(q)}`);
                                const items = res.threads || [];
                                const hydrated = await this.fetchThreadsBatchMetadata(acc.email, items.map(x => x.id), false);
                                await batchRun(hydrated, 8, async (th) => {
                                    if (th) { await this.applyRuleActionsToThread(th, rule); matchCount++; }
                                });
                            } catch (_) {}
                        }));
                    } else {
                        const matched = this.threads.filter(th => this.threadMatchesRule(th, rule));
                        await batchRun(matched, 8, async (th) => {
                            await this.applyRuleActionsToThread(th, rule);
                            matchCount++;
                        });
                    }
                    this.saveMeta(true);
                    this.updateDocTitle();
                    this.renderAccountControls();
                    this.renderSidebar();
                    this.renderThreadList();
                    this.refreshCustomFolderUnreadCounts().catch(() => {});
                    this.toast(`Filter applied to ${matchCount} conversation(s)`);
                })();
            },

            deleteFilterRule(id) {
                if (this.editingFilterRuleId === id) {
                    this.cancelEditFilterRule();
                }
                this.meta.filterRules = this.meta.filterRules.filter(r => r.id !== id);
                this.meta.deletedRuleIds = [...new Set([...(this.meta.deletedRuleIds || []), id])].slice(-300);
                this.saveMeta(true);
                this.renderActiveFiltersList();
                this.renderSidebar();
            },

            renderActiveFiltersList() {
                const el = document.getElementById('activeFiltersListEl');
                if (!el) return;
                const rules = this.getScopedFilterRules();
                if (!rules.length) {
                    el.innerHTML = `<div class="text-slate-400 py-3 text-center">No filter rules for ${this.accountScope === 'ALL' ? 'any account' : esc(this.accountScope)} yet.</div>`;
                    return;
                }
                el.innerHTML = rules.map(r => {
                    const isEditingThis = this.editingFilterRuleId === r.id;
                    const folderName = this.meta.customFolders.find(f => f.id === r.folderId)?.name;
                    const conds = [
                        r.from ? `from:${r.from}` : '',
                        r.to ? `to:${r.to}` : '',
                        r.subject ? `subject:${r.subject}` : '',
                        r.has ? `"${r.has}"` : '',
                        r.not ? `-${r.not}` : '',
                        r.hasAtt ? 'has:attachment' : ''
                    ].filter(Boolean).join(' • ');
                    const acts = [
                        folderName ? `Move → ${folderName}` : '',
                        r.category ? `Tab → ${r.category}` : '',
                        r.skipInbox ? 'Skip Inbox' : '',
                        r.star ? 'Star' : '',
                        r.markRead ? 'Mark Read' : '',
                        r.important ? 'Important' : ''
                    ].filter(Boolean).join(', ');
                    return `
                        <div class="p-2.5 rounded-xl ${isEditingThis ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-400 ring-1 ring-amber-400/50' : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'} border flex items-center justify-between gap-2 transition-colors">
                            <div class="min-w-0 flex-1">
                                <div class="font-semibold text-slate-800 dark:text-slate-100 truncate">If: ${esc(conds)}</div>
                                <div class="text-[11px] text-brand-600 dark:text-brand-400 truncate">Then: ${esc(acts || 'Keep in Inbox')}</div>
                            </div>
                            <div class="flex items-center gap-1 shrink-0">
                                <button type="button" onclick="app.editFilterRule('${esc(r.id)}')" class="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:text-brand-600 font-semibold inline-flex items-center gap-1 transition-colors" title="Edit this filter rule"><i class="ph-bold ph-pencil-simple text-xs"></i><span>Edit</span></button>
                                <button type="button" onclick="app.deleteFilterRule('${esc(r.id)}')" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 transition-colors" title="Delete filter rule"><i class="ph-bold ph-trash"></i></button>
                            </div>
                        </div>
                    `;
                }).join('');
            },

};
