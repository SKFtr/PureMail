// PureMail v45 — Contacts Directory, Mail Groups & Real-Time Autocomplete
import { FOLDER_COLORS, PALETTE, esc, extractEmailsFromHeader, extractCleanEmailList, formatEmailsOnly, renderAvatar } from './shared.js?v=58';

export const contactsAutocompleteMethods = {
            // =====================================================================
            // CONTACTS DIRECTORY, MAIL GROUPS & REAL-TIME AUTOCOMPLETE
            // =====================================================================
            mergeContactAccountsList(prevList, newAccEmail) {
                const set = new Set((Array.isArray(prevList) ? prevList : []).map(x => String(x || '').toLowerCase()).filter(Boolean));
                if (newAccEmail && newAccEmail !== 'ALL') set.add(String(newAccEmail).toLowerCase());
                return [...set];
            },

            contactBelongsToScope(rec, scope = this.accountScope) {
                if (!scope || scope === 'ALL') return true;
                const scLow = scope.toLowerCase();
                if (Array.isArray(rec?.accounts) && rec.accounts.length > 0) {
                    return rec.accounts.some(a => String(a || '').toLowerCase() === scLow);
                }
                if (rec?.accountEmail) {
                    return rec.accountEmail === 'ALL' || rec.accountEmail.toLowerCase() === scLow;
                }
                // Legacy un-tagged contact fallback: attribute to primary account until synced
                const primaryLow = (this.accounts[0]?.email || '').toLowerCase();
                return scLow === primaryLow;
            },

            getScopedContactGroups(scope = this.accountScope) {
                const groups = this.meta.contactGroups || [];
                if (!scope || scope === 'ALL') return groups;
                const scLow = scope.toLowerCase();
                return groups.filter(g => !g.accountEmail || g.accountEmail === 'ALL' || g.accountEmail.toLowerCase() === scLow);
            },

            harvestContactsFromThread(t, freqBoost = 1) {
                if (!t?.messages) return;
                const accEm = (t.accountEmail || '').toLowerCase();
                t.messages.forEach(m => {
                    if (m.senderEmail && m.senderEmail.includes('@')) {
                        const em = m.senderEmail.toLowerCase().trim();
                        const prev = this.harvestedContacts.get(em);
                        this.harvestedContacts.set(em, {
                            name: m.senderName && m.senderName !== 'Unknown' ? m.senderName : (prev?.name || em.split('@')[0]),
                            email: em,
                            freq: (prev?.freq || 0) + freqBoost,
                            accounts: this.mergeContactAccountsList(prev?.accounts, accEm)
                        });
                    }
                    extractEmailsFromHeader(m.to).concat(extractEmailsFromHeader(m.cc)).forEach(rec => {
                        const prev = this.harvestedContacts.get(rec.email);
                        this.harvestedContacts.set(rec.email, {
                            name: rec.name || prev?.name || rec.email.split('@')[0],
                            email: rec.email,
                            freq: (prev?.freq || 0) + freqBoost,
                            accounts: this.mergeContactAccountsList(prev?.accounts, accEm)
                        });
                    });
                });
                this._contactsDirty = true;
                this.schedulePersistContactsCache();
            },

            async autoSyncAllMailContacts(manualToast = false) {
                if (!this.accounts.length || this.contactSyncing) return;
                this.contactSyncing = true;
                const statusEl = document.getElementById('contactSyncStatusText');
                if (statusEl) statusEl.textContent = 'Syncing contacts…';
                let discovered = 0;
                let photosAdded = 0;

                for (const acc of this.accounts) {
                    const accLow = acc.email.toLowerCase();
                    // 1. Sync Google Contacts (connections) & Gmail "Other Contacts" (everyone emailed/interacted with)
                    const endpoints = [
                        'https://people.googleapis.com/v1/people/me/connections?personFields=names,emailAddresses,photos,organizations,phoneNumbers&pageSize=500',
                        'https://people.googleapis.com/v1/otherContacts?readMask=names,emailAddresses,photos&pageSize=500'
                    ];
                    for (const baseEp of endpoints) {
                        let nextToken = '';
                        let pages = 0;
                        while (pages < 4) {
                            pages++;
                            try {
                                const url = nextToken ? `${baseEp}&pageToken=${encodeURIComponent(nextToken)}` : baseEp;
                                const r = await fetch(url, { headers: { Authorization: `Bearer ${acc.accessToken}` } });
                                if (!r.ok) break;
                                const d = await r.json();
                                const people = d.connections || d.otherContacts || [];
                                people.forEach(p => {
                                    const name = p.names?.[0]?.displayName || '';
                                    const company = p.organizations?.[0]?.name || '';
                                    const phone = p.phoneNumbers?.[0]?.value || '';
                                    const realPhoto = (p.photos || []).find(ph => ph.url && !ph.default)?.url || '';
                                    (p.emailAddresses || []).forEach(ea => {
                                        const em = ea.value?.toLowerCase()?.trim();
                                        if (!em || !em.includes('@')) return;
                                        if (realPhoto && this.registerContactPhoto(em, realPhoto, name)) photosAdded++;
                                        const prev = this.harvestedContacts.get(em);
                                        if (!prev) discovered++;
                                        this.harvestedContacts.set(em, {
                                            name: name || prev?.name || em.split('@')[0],
                                            email: em,
                                            company: company || prev?.company || '',
                                            phone: phone || prev?.phone || '',
                                            freq: Math.max(prev?.freq || 0, d.connections ? 15 : 6),
                                            accounts: this.mergeContactAccountsList(prev?.accounts, accLow)
                                        });
                                        if (d.connections) {
                                            const existingSaved = (this.meta.contacts || []).find(c => c.email?.toLowerCase().trim() === em);
                                            if (existingSaved) {
                                                existingSaved.accounts = this.mergeContactAccountsList(existingSaved.accounts, accLow);
                                            } else {
                                                this.meta.contacts.push({
                                                    id: 'ct_' + Math.random().toString(36).slice(2, 9),
                                                    name: name || em.split('@')[0],
                                                    email: em,
                                                    company,
                                                    phone,
                                                    photoURL: realPhoto || '',
                                                    groups: [],
                                                    accounts: [accLow]
                                                });
                                            }
                                        }
                                    });
                                });
                                nextToken = d.nextPageToken || '';
                                if (!nextToken) break;
                            } catch (_) { break; }
                        }
                    }

                    // 2. Deep Gmail Header Auto-Harvester (Batched & Priority-Yielding — zero Gmail burst congestion!)
                    const alreadyRich = !manualToast && this.harvestedContacts.size >= 60;
                    const scanQueries = alreadyRich
                        ? [{ q: 'in:sent', max: 60, weight: 5 }]
                        : [
                            { q: 'in:sent', max: 100, weight: 5 },
                            { q: '-in:spam -in:trash', max: 100, weight: 2 }
                        ];
                    for (const sq of scanQueries) {
                        try {
                            if (!manualToast) await this.waitForUserPriorityClear();
                            const list = await this.gmailReq(acc.email, `/threads?maxResults=${sq.max}&q=${encodeURIComponent(sq.q)}`);
                            const rawItems = list.threads || [];
                            const missingIds = [];
                            rawItems.forEach(it => {
                                const cached = this.threadCache.get(`${acc.email}::${it.id}`);
                                if (cached) this.harvestContactsFromThread(cached, sq.weight);
                                else missingIds.push(it.id);
                            });
                            if (missingIds.length) {
                                if (!manualToast) await this.waitForUserPriorityClear();
                                const prevCount = this.harvestedContacts.size;
                                await this.fetchThreadsBatchMetadata(acc.email, missingIds.slice(0, 80), false);
                                discovered += Math.max(0, this.harvestedContacts.size - prevCount);
                            }
                        } catch (_) {}
                    }
                }

                this.contactSyncing = false;
                this._contactsDirty = true;
                this.saveMeta(false, Boolean(manualToast));
                this.schedulePersistContactsCache();
                this.renderSidebar();
                if (!document.getElementById('contactsModal')?.classList.contains('hidden')) this.renderContactsModal();
                if (photosAdded > 0) {
                    this.renderThreadList();
                    if (this.activeKey) this.renderReader();
                }
                const totalCount = this.getUnifiedContacts().length;
                if (statusEl) statusEl.textContent = `Auto-synced (${totalCount})`;
                if (manualToast) {
                    this.toast(`Synced ${totalCount} mail contacts${discovered ? ` (+${discovered} new)` : ''}`);
                }
            },

            getUnifiedContactsCount() {
                return this.getUnifiedContacts().length;
            },

            getUnifiedContacts(scope = this.accountScope) {
                const effScope = scope || 'ALL';
                if (!this._contactsDirty && this._unifiedContactsScope === effScope && Array.isArray(this._unifiedContactsCache)) {
                    return this._unifiedContactsCache;
                }
                const map = new Map();
                (this.meta.contacts || []).forEach(c => {
                    if (!c.email) return;
                    const em = c.email.toLowerCase().trim();
                    const hc = this.harvestedContacts.get(em);
                    const mergedAccs = [...new Set([...(c.accounts || []), ...(hc?.accounts || [])])];
                    const candidate = { ...c, accounts: mergedAccs.length ? mergedAccs : c.accounts };
                    if (!this.contactBelongsToScope(candidate, effScope)) return;
                    map.set(em, {
                        id: c.id,
                        name: c.name || em.split('@')[0],
                        email: em,
                        company: c.company || '',
                        phone: c.phone || '',
                        groups: c.groups || [],
                        accounts: mergedAccs,
                        saved: true,
                        freq: 100 + (hc?.freq || 0)
                    });
                });
                this.harvestedContacts.forEach((hc, em) => {
                    if (!map.has(em) && this.contactBelongsToScope(hc, effScope)) {
                        map.set(em, {
                            id: null,
                            name: hc.name || em.split('@')[0],
                            email: em,
                            company: hc.company || '',
                            phone: hc.phone || '',
                            groups: [],
                            accounts: hc.accounts || [],
                            saved: false,
                            freq: hc.freq || 1
                        });
                    }
                });
                const sorted = [...map.values()].sort((a, b) =>
                    (Number(b.saved) - Number(a.saved)) || (b.freq - a.freq) || (a.name < b.name ? -1 : (a.name > b.name ? 1 : 0))
                );
                if (effScope === (this.accountScope || 'ALL')) {
                    this._unifiedContactsCache = sorted;
                    this._unifiedContactsScope = effScope;
                    this._cachedContactsCount = sorted.length;
                    this._contactsDirty = false;
                }
                return sorted;
            },

            isContactSaved(email) {
                const em = (email || '').toLowerCase().trim();
                return (this.meta.contacts || []).some(c => c.email.toLowerCase().trim() === em && this.contactBelongsToScope(c));
            },

            quickSaveSenderContact(name, email) {
                const em = (email || '').toLowerCase().trim();
                if (!em) return;
                const ownerAcc = (this.getActiveThreadAccountEmail() || (this.accountScope !== 'ALL' ? this.accountScope : this.accounts[0]?.email) || '').toLowerCase();
                const existing = (this.meta.contacts || []).find(c => c.email.toLowerCase().trim() === em);
                if (!existing) {
                    this.meta.contacts.unshift({
                        id: 'ct_' + Date.now(),
                        name: name || em.split('@')[0],
                        email: em,
                        company: '',
                        phone: '',
                        groups: [],
                        accounts: ownerAcc ? [ownerAcc] : []
                    });
                    this._contactsDirty = true;
                    this.saveMeta();
                    this.renderSidebar();
                    if (this.activeKey) this.renderReader();
                    this.toast(`Saved ${name || em} to Contacts`);
                } else {
                    if (ownerAcc) {
                        existing.accounts = this.mergeContactAccountsList(existing.accounts, ownerAcc);
                        this._contactsDirty = true;
                        this.saveMeta();
                    }
                    this.openContactsModal(null, existing.id);
                }
            },

            syncRecipientBoxCountClasses(fieldId) {
                const box = document.getElementById(`${fieldId}Box`);
                if (!box) return;
                const cnt = this.recipChips[fieldId]?.length || 0;
                box.classList.toggle('pm-recip-has-chips', cnt > 0);
                box.classList.toggle('pm-recip-single', cnt === 1);
                box.classList.toggle('pm-recip-multi', cnt >= 2);
                box.style.setProperty('--pm-chip-cols', String(Math.max(1, Math.min(cnt, 6))));
            },

            setRecipientFieldEditable(fieldId, editable) {
                const inp = document.getElementById(fieldId);
                const box = document.getElementById(`${fieldId}Box`);
                if (!inp || !inp.dataset.recipChip) return;
                this.syncRecipientBoxCountClasses(fieldId);
                if (editable) {
                    inp.readOnly = false;
                    inp.removeAttribute('tabindex');
                    box?.classList.remove('pm-recip-locked');
                    box?.classList.add('pm-recip-editing');
                } else {
                    inp.readOnly = true;
                    inp.setAttribute('tabindex', '-1');
                    box?.classList.add('pm-recip-locked');
                    box?.classList.remove('pm-recip-editing');
                }
            },

            activateRecipientField(fieldId) {
                const inp = document.getElementById(fieldId);
                if (!inp) return;
                if (inp.dataset.recipChip) {
                    this.setRecipientFieldEditable(fieldId, true);
                }
                inp.focus();
            },

            renderRecipientChips(fieldId) {
                const chipsWrap = document.getElementById(`${fieldId}Chips`);
                const inp = document.getElementById(fieldId);
                if (!chipsWrap || !inp) return;
                const list = this.recipChips[fieldId] || [];
                this.syncRecipientBoxCountClasses(fieldId);
                chipsWrap.innerHTML = list.map((em, idx) => `<span ondblclick="event.stopPropagation();app.editRecipientChip('${fieldId}', ${idx})" title="${esc(em)} (Double-click to edit)" class="pm-recip-chip inline-flex items-center justify-between gap-1 pl-2 pr-1 py-0.5 rounded-md bg-slate-100/95 dark:bg-slate-800/95 border border-slate-200/90 dark:border-slate-700/90 text-[11px] font-medium text-slate-800 dark:text-slate-100 min-w-0 max-w-full select-none"><span class="min-w-0 flex-1 truncate leading-snug">${esc(em)}</span><button type="button" onclick="event.stopPropagation();app.removeRecipientChip('${fieldId}', ${idx})" class="pm-chip-x w-4 h-4 rounded hover:bg-rose-500 hover:text-white text-slate-400 dark:text-slate-400 inline-flex items-center justify-center shrink-0 transition-colors" title="Remove ${esc(em)}"><i class="ph-bold ph-x text-[8.5px]"></i></button></span>`).join('');
                const defaultPh = (fieldId === 'asFrom' || fieldId === 'frFrom')
                    ? 'Add sender email(s)...'
                    : ((fieldId === 'asTo' || fieldId === 'frTo')
                        ? 'Add recipient email(s)...'
                        : (fieldId === 'compTo'
                            ? 'Add email or mail group...'
                            : (fieldId.toLowerCase().includes('bcc') ? 'Add Bcc email...' : (fieldId.toLowerCase().includes('cc') ? 'Add Cc email...' : 'Add email or group...'))));
                inp.placeholder = list.length > 0 ? 'Add another mail…' : defaultPh;
                if (fieldId.startsWith('as')) this.syncAdvInputClearBtn?.(inp);
            },

            setRecipientFieldValue(fieldId, rawVal = '') {
                const inp = document.getElementById(fieldId);
                if (!inp) return;
                if (!inp.dataset.recipChip) {
                    inp.value = formatEmailsOnly(rawVal);
                    return;
                }
                const emails = extractCleanEmailList(rawVal);
                this.recipChips[fieldId] = emails;
                inp.value = '';
                this.renderRecipientChips(fieldId);
                if (document.activeElement !== inp) {
                    this.setRecipientFieldEditable(fieldId, false);
                }
            },

            getRecipientFieldValue(fieldId) {
                const inp = document.getElementById(fieldId);
                if (!inp) return '';
                if (!inp.dataset.recipChip) {
                    return formatEmailsOnly(inp.value) || inp.value.replace(/,\s*$/, '').trim();
                }
                const committed = this.recipChips[fieldId] || [];
                const typedRaw = inp.value.replace(/[,;\s]+$/, '').trim();
                const typedEmails = extractCleanEmailList(typedRaw);
                const extra = typedEmails.length ? typedEmails : (typedRaw ? [typedRaw] : []);
                const combined = [];
                const seen = new Set();
                [...committed, ...extra].forEach(em => {
                    const clean = em.toLowerCase().trim();
                    if (clean && !seen.has(clean)) { seen.add(clean); combined.push(clean); }
                });
                return combined.join(', ');
            },

            appendRecipientsToField(fieldId, emailsInput) {
                const inp = document.getElementById(fieldId);
                const newEmails = Array.isArray(emailsInput)
                    ? emailsInput.flatMap(x => extractCleanEmailList(x))
                    : extractCleanEmailList(emailsInput);
                if (!inp) return;
                if (!inp.dataset.recipChip) {
                    const cur = extractCleanEmailList(inp.value);
                    const merged = [...new Set([...cur, ...newEmails])];
                    inp.value = merged.join(', ');
                    return;
                }
                const cur = this.recipChips[fieldId] || [];
                const seen = new Set(cur);
                newEmails.forEach(em => {
                    if (em && !seen.has(em)) { seen.add(em); cur.push(em); }
                });
                this.recipChips[fieldId] = cur;
                inp.value = '';
                this.renderRecipientChips(fieldId);
                const box = document.getElementById(`${fieldId}Box`);
                if (box) box.scrollTop = box.scrollHeight;
                if (fieldId.startsWith('comp')) this.syncActiveComposeSessionFromDOM();
            },

            commitTypedRecipientToken(fieldId) {
                const inp = document.getElementById(fieldId);
                if (!inp || !inp.dataset.recipChip) return false;
                const raw = inp.value.replace(/[,;]+$/, '').trim();
                if (!raw) { inp.value = ''; return false; }
                const extracted = extractCleanEmailList(raw);
                if (extracted.length > 0) {
                    this.appendRecipientsToField(fieldId, extracted);
                    document.getElementById('acDropdown')?.classList.add('hidden');
                    return true;
                }
                return false;
            },

            removeRecipientChip(fieldId, idx) {
                const arr = this.recipChips[fieldId] || [];
                if (idx >= 0 && idx < arr.length) {
                    arr.splice(idx, 1);
                    this.recipChips[fieldId] = arr;
                    this.renderRecipientChips(fieldId);
                    if (fieldId.startsWith('comp')) this.syncActiveComposeSessionFromDOM();
                }
            },

            editRecipientChip(fieldId, idx) {
                const arr = this.recipChips[fieldId] || [];
                const inp = document.getElementById(fieldId);
                if (!inp || idx < 0 || idx >= arr.length) return;
                const [em] = arr.splice(idx, 1);
                this.recipChips[fieldId] = arr;
                this.renderRecipientChips(fieldId);
                this.setRecipientFieldEditable(fieldId, true);
                inp.value = em;
                inp.focus();
                inp.select();
                if (fieldId.startsWith('comp')) this.syncActiveComposeSessionFromDOM();
            },

            bindEmailAutocompleteInputs() {
                const ids = ['searchInput', 'compTo', 'compCc', 'compBcc', 'inlineFwdTo', 'inlineFwdCc', 'inlineFwdBcc', 'asFrom', 'asTo', 'frFrom', 'frTo'];
                ids.forEach(id => {
                    const inp = document.getElementById(id);
                    if (!inp) return;
                    const isChipBox = Boolean(inp.dataset.recipChip);

                    inp.addEventListener('input', () => {
                        if (id === 'searchInput') {
                            document.getElementById('advSearchPopover')?.classList.add('hidden');
                            this.syncSearchClearBtn();
                        }
                        if (inp.hasAttribute('oninput') && id.startsWith('as')) {
                            this.syncAdvInputClearBtn(inp);
                        }
                        if (isChipBox && /[,;]/.test(inp.value)) {
                            const parts = inp.value.split(/[,;]+/);
                            const completeParts = parts.slice(0, -1).join(',');
                            const trailing = parts[parts.length - 1] || '';
                            const extracted = extractCleanEmailList(completeParts);
                            if (extracted.length) {
                                this.appendRecipientsToField(id, extracted);
                                inp.value = trailing.trimStart();
                            }
                        }
                        this.updateAutocompleteForInput(inp);
                    });

                    if (isChipBox) {
                        this.setRecipientFieldEditable(id, false);
                        inp.addEventListener('mousedown', () => {
                            if (inp.readOnly) this.setRecipientFieldEditable(id, true);
                        });
                        inp.addEventListener('paste', (e) => {
                            if (inp.readOnly) this.setRecipientFieldEditable(id, true);
                            const pasted = (e.clipboardData || window.clipboardData)?.getData('text/plain') || '';
                            const extracted = extractCleanEmailList(pasted);
                            if (extracted.length > 1 || (extracted.length === 1 && (pasted.includes('<') || pasted.includes(',') || pasted.includes(';')))) {
                                e.preventDefault();
                                this.appendRecipientsToField(id, extracted);
                                document.getElementById('acDropdown')?.classList.add('hidden');
                            }
                        });
                        inp.addEventListener('blur', () => {
                            setTimeout(() => {
                                if (document.activeElement !== inp) {
                                    this.commitTypedRecipientToken(id);
                                    this.setRecipientFieldEditable(id, false);
                                    if (id.startsWith('comp')) this.syncActiveComposeSessionFromDOM();
                                }
                            }, 130);
                        });
                    }

                    inp.addEventListener('focus', () => {
                        if (isChipBox && inp.readOnly) return;
                        if (inp.value.trim()) this.updateAutocompleteForInput(inp);
                    });
                    inp.addEventListener('keydown', (e) => this.handleAutocompleteKeydown(e, inp));
                });
            },

            getActiveTokenInfo(inp) {
                const mode = inp.dataset.ac;
                const val = inp.value;
                if (mode === 'search') {
                    const caret = inp.selectionStart ?? val.length;
                    const before = val.slice(0, caret);
                    const after = val.slice(caret);
                    const lastSpace = before.lastIndexOf(' ');
                    const prefix = lastSpace >= 0 ? before.slice(0, lastSpace + 1) : '';
                    const rawToken = before.slice(lastSpace + 1);
                    const opMatch = rawToken.match(/^(from:|to:|cc:|bcc:)(.*)$/i);
                    return {
                        prefix,
                        opPrefix: opMatch ? opMatch[1] : '',
                        token: (opMatch ? opMatch[2] : rawToken).trim(),
                        hasExplicitOp: Boolean(opMatch),
                        suffix: after
                    };
                }
                if (mode !== 'multi') return { prefix: '', opPrefix: '', token: val.trim(), suffix: '' };
                const caret = inp.selectionStart ?? val.length;
                const before = val.slice(0, caret);
                const after = val.slice(caret);
                const lastComma = before.lastIndexOf(',');
                const prefix = lastComma >= 0 ? before.slice(0, lastComma + 1) + ' ' : '';
                const token = before.slice(lastComma + 1).trim();
                return { prefix, opPrefix: '', token, suffix: after };
            },

            scoreContactMatch(c, q, groupNames = '') {
                if (!q) return c.freq + (c.saved ? 80 : 0);
                const nameLow = (c.name || '').toLowerCase();
                const emLow = (c.email || '').toLowerCase();
                let score = 0;
                if (emLow.startsWith(q) || nameLow.startsWith(q)) score = 1000;
                else if (nameLow.split(/[\s._-]+/).some(w => w.startsWith(q))) score = 750;
                else if (emLow.split('@')[1]?.startsWith(q)) score = 450;
                else if (nameLow.includes(q) || emLow.includes(q) || groupNames.includes(q)) score = 250;
                if (!score) return 0;
                return score + Math.min(180, (c.freq || 1) * 5) + (c.saved ? 80 : 0);
            },

            updateAutocompleteForInput(inp) {
                const dd = document.getElementById('acDropdown');
                const mode = inp.dataset.ac;
                const { token, hasExplicitOp, opPrefix } = this.getActiveTokenInfo(inp);
                const q = token.toLowerCase();

                // Do not pop up for non-recipient Gmail operators like has:attachment or is:unread
                if (mode === 'search' && !hasExplicitOp && token.includes(':')) {
                    dd.classList.add('hidden');
                    this.acState.inputEl = null;
                    return;
                }

                if (!q && !(mode === 'search' && hasExplicitOp)) {
                    dd.classList.add('hidden');
                    this.acState.inputEl = null;
                    return;
                }

                const items = [];
                const isMulti = mode === 'multi';
                const isSearch = mode === 'search';

                // 1. Match Mail Groups first (for multi-recipient fields)
                if (isMulti && q) {
                    this.getScopedContactGroups().forEach(g => {
                        const members = this.getUnifiedContacts().filter(c => (c.groups || []).includes(g.id));
                        if (members.length && g.name.toLowerCase().includes(q)) {
                            items.push({
                                kind: 'group',
                                groupId: g.id,
                                title: g.name,
                                subtitle: `${members.length} member(s): ${members.map(m => m.email).slice(0, 3).join(', ')}`,
                                emails: members.map(m => m.email.toLowerCase().trim())
                            });
                        }
                    });
                }

                // 1b. In Main Search Box: prepend direct Exact-Word Full-Mail Search & Operator suggestions so Enter never hijacks words into random contacts!
                const fullInputVal = inp.value.trim();
                if (isSearch && fullInputVal && !hasExplicitOp) {
                    items.push({
                        kind: 'search_exact',
                        query: fullInputVal
                    });
                    // Match Custom Folders belonging to the active Mail ID
                    this.getScopedCustomFolders().forEach(cf => {
                        if (cf.name.toLowerCase().includes(q)) {
                            items.push({
                                kind: 'search_folder',
                                folderName: cf.name,
                                labelOp: cf.name.includes(' ') ? `label:"${cf.name}"` : `label:${cf.name}`
                            });
                        }
                    });
                }

                // 2. Ranked Match Contacts (Saved + Auto-Synced Mail Contacts)
                const scored = [];
                for (const c of this.getUnifiedContacts()) {
                    const groupNames = (c.groups || []).map(gid => this.meta.contactGroups.find(g => g.id === gid)?.name || '').join(' ').toLowerCase();
                    const sc = this.scoreContactMatch(c, q, groupNames);
                    // In search box without from:/to:, only show strong prefix/word matches (score >= 450) so random substring contacts don't clutter word search
                    if (sc >= (isSearch && !hasExplicitOp ? 450 : 1)) scored.push({ c, sc });
                }
                scored.sort((a, b) => b.sc - a.sc).slice(0, isSearch ? 6 : 9).forEach(({ c }) => {
                    items.push({
                        kind: 'contact',
                        name: c.name,
                        email: c.email,
                        saved: c.saved,
                        groups: c.groups || [],
                        isSearch,
                        opPrefix: opPrefix || ''
                    });
                });

                // 3. Offer 1-click Save Contact only in composer/forward fields (never in search/filter boxes)
                const isFilterInput = ['asFrom', 'asTo', 'frFrom', 'frTo'].includes(inp.id);
                if (!isSearch && !isFilterInput && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(q) && !this.isContactSaved(q)) {
                    items.push({ kind: 'save_new', email: q });
                }

                if (!items.length) {
                    dd.classList.add('hidden');
                    return;
                }

                // CRITICAL: In search mode, activeIdx defaults to -1 so pressing Enter searches the user's exact typed word!
                const defaultIdx = isSearch ? -1 : (items[0]?.kind === 'save_new' ? -1 : 0);
                this.acState = { inputEl: inp, items, activeIdx: defaultIdx };
                this.renderAutocompleteDropdown();
            },

            renderAutocompleteDropdown() {
                const dd = document.getElementById('acDropdown');
                const { inputEl, items, activeIdx } = this.acState;
                if (!inputEl || !items.length) { dd.classList.add('hidden'); return; }

                const anchorBox = inputEl.closest('.pm-recip-box') || inputEl;
                const rect = anchorBox.getBoundingClientRect();
                const minDesiredW = Math.min(430, window.innerWidth - 16);
                const ddWidth = Math.max(minDesiredW, Math.min(540, rect.width));
                dd.style.width = `${ddWidth}px`;
                dd.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - ddWidth - 8))}px`;
                const spaceBelow = window.innerHeight - rect.bottom;
                if (spaceBelow < 220 && rect.top > 240) {
                    dd.style.top = 'auto';
                    dd.style.bottom = `${window.innerHeight - rect.top + 4}px`;
                } else {
                    dd.style.bottom = 'auto';
                    dd.style.top = `${rect.bottom + 4}px`;
                }

                dd.innerHTML = items.map((it, idx) => {
                    const activeCls = idx === activeIdx ? 'bg-brand-50 dark:bg-brand-500/20' : 'hover:bg-slate-50 dark:hover:bg-slate-800';
                    if (it.kind === 'search_exact') {
                        const cleanWord = it.query.replace(/"/g, '').trim();
                        const attModeTxt = this.searchIncludeAttachments ? 'Mail + Attachments' : 'Mail Text Only (no attachments)';
                        return `
                            <div onmousedown="event.preventDefault();app.pickAutocompleteItem(${idx})" class="px-3 py-2.5 cursor-pointer border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 ${activeCls}">
                                <div class="flex items-center gap-2.5 min-w-0">
                                    <span class="w-7 h-7 rounded-lg bg-brand-600 text-white flex items-center justify-center shrink-0"><i class="ph-bold ph-magnifying-glass text-sm"></i></span>
                                    <div class="min-w-0">
                                        <div class="font-bold text-slate-900 dark:text-white truncate">Search ${this.accountScope === 'ALL' ? 'Unified Mail' : esc(this.accountScope)} for &ldquo;${esc(it.query)}&rdquo;</div>
                                        <div class="text-[10.5px] text-slate-400 truncate">Mode: <strong class="text-emerald-600 dark:text-emerald-400">${attModeTxt}</strong> &bull; Ranked across Inbox, Sent, Archive, Folders &amp; Trash</div>
                                    </div>
                                </div>
                                <div class="flex items-center gap-1 shrink-0">
                                    <button type="button" onmousedown="event.preventDefault();event.stopPropagation();app.runSearchWithAttachmentChoice(${!this.searchIncludeAttachments})" class="px-1.5 py-0.5 rounded bg-emerald-50 hover:bg-emerald-600 hover:text-white dark:bg-emerald-500/15 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300" title="${this.searchIncludeAttachments ? 'Search mail text only (exclude attachments)' : 'Search along with attachments too'}">${this.searchIncludeAttachments ? 'Mail Only' : '+ Attach'}</button>
                                    <button type="button" onmousedown="event.preventDefault();event.stopPropagation();app.runQuickOperatorSearch('subject:(${esc(cleanWord).replace(/'/g, '')})')" class="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-brand-600 hover:text-white dark:bg-slate-800 text-[10px] font-semibold text-slate-600 dark:text-slate-300" title="Search only in Subject">subject:</button>
                                    <button type="button" onmousedown="event.preventDefault();event.stopPropagation();app.runQuickOperatorSearch('filename:${esc(cleanWord).replace(/'/g, '')}')" class="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-brand-600 hover:text-white dark:bg-slate-800 text-[10px] font-semibold text-slate-600 dark:text-slate-300" title="Search attachment filenames">file:</button>
                                </div>
                            </div>
                        `;
                    }
                    if (it.kind === 'search_folder') {
                        return `
                            <div onmousedown="event.preventDefault();app.pickAutocompleteItem(${idx})" class="px-3 py-2 cursor-pointer flex items-center justify-between gap-2 ${activeCls}">
                                <div class="flex items-center gap-2.5 min-w-0">
                                    <span class="w-7 h-7 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0"><i class="ph-bold ph-folder text-sm"></i></span>
                                    <div class="min-w-0">
                                        <div class="font-semibold text-slate-900 dark:text-white truncate">Folder: ${esc(it.folderName)}</div>
                                        <div class="text-[10.5px] text-slate-400 truncate">${esc(it.labelOp)}</div>
                                    </div>
                                </div>
                            </div>
                        `;
                    }
                    if (it.kind === 'group') {
                        return `
                            <div onmousedown="event.preventDefault();app.pickAutocompleteItem(${idx})" class="px-3 py-2 cursor-pointer flex items-center justify-between gap-2 ${activeCls}">
                                <div class="flex items-center gap-2.5 min-w-0">
                                    <span class="w-7 h-7 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0"><i class="ph-bold ph-users-three text-sm"></i></span>
                                    <div class="min-w-0">
                                        <div class="font-bold text-slate-900 dark:text-white truncate">${esc(it.title)} <span class="text-[10px] px-1.5 py-0.2 rounded bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300">Mail Group</span></div>
                                        <div class="text-[11px] text-slate-400 truncate">${esc(it.subtitle)}</div>
                                    </div>
                                </div>
                            </div>
                        `;
                    }
                    if (it.kind === 'save_new') {
                        return `
                            <div onmousedown="event.preventDefault();app.pickAutocompleteItem(${idx})" class="px-3 py-2 cursor-pointer border-t border-slate-100 dark:border-slate-800 flex items-center gap-2 text-emerald-600 dark:text-emerald-400 font-semibold ${activeCls}">
                                <i class="ph-bold ph-user-plus text-sm"></i>
                                <span class="truncate">+ Save "${esc(it.email)}" to Contacts &amp; Groups</span>
                            </div>
                        `;
                    }
                    const groupPillsHtml = !it.isSearch
                        ? (it.groups || []).map(gid => {
                              const g = this.meta.contactGroups.find(x => x.id === gid);
                              return g ? `<span class="text-[9px] px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 leading-tight">${esc(g.name)}</span>` : '';
                          }).filter(Boolean).join('')
                        : '';
                    const searchOpsHtml = it.isSearch
                        ? `<div class="flex items-center gap-1 shrink-0 self-center">
                               <button type="button" onmousedown="event.preventDefault();event.stopPropagation();app.pickSearchOperatorEmail(${idx}, 'from:')" class="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-brand-600 hover:text-white dark:bg-slate-800 dark:hover:bg-brand-600 text-[10px] font-semibold text-slate-500 dark:text-slate-300">from:</button>
                               <button type="button" onmousedown="event.preventDefault();event.stopPropagation();app.pickSearchOperatorEmail(${idx}, 'to:')" class="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-brand-600 hover:text-white dark:bg-slate-800 dark:hover:bg-brand-600 text-[10px] font-semibold text-slate-500 dark:text-slate-300">to:</button>
                           </div>`
                        : '';
                    return `
                        <div onmousedown="event.preventDefault();app.pickAutocompleteItem(${idx})" class="px-3 py-2 cursor-pointer flex items-start justify-between gap-2.5 ${activeCls}" title="${esc(it.name)} <${esc(it.email)}>">
                            <div class="flex items-start gap-2.5 min-w-0 flex-1">
                                <div class="pt-0.5 shrink-0">${renderAvatar('', it.name, it.email, PALETTE[it.email.charCodeAt(0) % PALETTE.length], 'w-7 h-7', 'rounded-full')}</div>
                                <div class="min-w-0 flex-1">
                                    <div class="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5 leading-snug break-words">
                                        <span class="break-words">${esc(it.name)}</span>
                                        ${it.saved ? '<i class="ph-fill ph-check-circle text-emerald-500 text-[11px] shrink-0" title="Saved Contact"></i>' : ''}
                                    </div>
                                    <div class="text-[11.5px] text-brand-600 dark:text-brand-400 font-medium whitespace-normal break-all leading-snug">${esc(it.email)}</div>
                                    ${groupPillsHtml ? `<div class="flex flex-wrap items-center gap-1 mt-1">${groupPillsHtml}</div>` : ''}
                                </div>
                            </div>
                            ${searchOpsHtml}
                        </div>
                    `;
                }).join('');

                dd.classList.remove('hidden');
            },

            handleAutocompleteKeydown(e, inp) {
                const dd = document.getElementById('acDropdown');
                const isChipBox = Boolean(inp.dataset.recipChip);
                const ddOpen = !dd.classList.contains('hidden') && this.acState.inputEl === inp && this.acState.items.length > 0;

                if (isChipBox) {
                    if (e.key === 'Backspace' && !inp.value && (this.recipChips[inp.id]?.length || 0) > 0) {
                        e.preventDefault();
                        this.removeRecipientChip(inp.id, this.recipChips[inp.id].length - 1);
                        return;
                    }
                    if ((e.key === ',' || e.key === ';' || (e.key === ' ' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inp.value.trim()))) && inp.value.trim()) {
                        if (this.commitTypedRecipientToken(inp.id)) {
                            e.preventDefault();
                            return;
                        }
                    }
                    if (e.key === 'Enter' && (!ddOpen || this.acState.activeIdx < 0) && inp.value.trim()) {
                        if (this.commitTypedRecipientToken(inp.id)) {
                            e.preventDefault();
                            return;
                        }
                    }
                }

                if (!ddOpen) return;
                const len = this.acState.items.length;

                if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    this.acState.activeIdx = (this.acState.activeIdx + 1) % len;
                    this.renderAutocompleteDropdown();
                } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    this.acState.activeIdx = (this.acState.activeIdx - 1 + len) % len;
                    this.renderAutocompleteDropdown();
                } else if (e.key === 'Enter' && this.acState.activeIdx >= 0) {
                    e.preventDefault();
                    this.pickAutocompleteItem(this.acState.activeIdx, true);
                } else if (e.key === 'Tab' && this.acState.activeIdx >= 0) {
                    e.preventDefault();
                    this.pickAutocompleteItem(this.acState.activeIdx, false);
                } else if (e.key === 'Escape') {
                    dd.classList.add('hidden');
                }
            },

            pickSearchOperatorEmail(idx, forcedOp) {
                const { inputEl, items } = this.acState;
                const item = items[idx];
                if (!inputEl || !item) return;
                this._suppressOutsideCloseUntil = Date.now() + 500;
                const { prefix, suffix } = this.getActiveTokenInfo(inputEl);
                inputEl.value = `${prefix}${forcedOp}${item.email} ${suffix.trimStart()}`.trim();
                document.getElementById('acDropdown')?.classList.add('hidden');
                this.searchQuery = inputEl.value;
                this.activeKey = null;
                document.getElementById('clearSearchBtn')?.classList.remove('hidden');
                this.loadCurrentMailbox();
            },

            pickAutocompleteItem(idx, runSearchIfSearchBox = true) {
                const { inputEl, items } = this.acState;
                const item = items[idx];
                const dd = document.getElementById('acDropdown');
                if (!inputEl || !item) return;
                this._suppressOutsideCloseUntil = Date.now() + 500;

                if (item.kind === 'search_exact') {
                    dd.classList.add('hidden');
                    inputEl.value = item.query;
                    this.searchQuery = item.query.trim();
                    this.activeKey = null;
                    document.getElementById('clearSearchBtn')?.classList.toggle('hidden', !this.searchQuery);
                    this.resetListScroll();
                    this.resetReaderScroll();
                    this.loadCurrentMailbox(true);
                    return;
                }
                if (item.kind === 'search_folder') {
                    dd.classList.add('hidden');
                    inputEl.value = `${item.labelOp} `;
                    this.syncSearchClearBtn();
                    inputEl.focus();
                    return;
                }
                if (item.kind === 'save_new') {
                    dd.classList.add('hidden');
                    this.quickSaveSenderContact(item.email.split('@')[0], item.email);
                    this.openContactsModal(inputEl.id);
                    return;
                }

                const { prefix, opPrefix, suffix } = this.getActiveTokenInfo(inputEl);
                const mode = inputEl.dataset.ac;

                if (mode === 'search') {
                    const inserted = `${prefix}${opPrefix || ''}${item.email}`;
                    inputEl.value = runSearchIfSearchBox ? `${inserted} ${suffix.trimStart()}`.trim() : `${inserted} `;
                    dd.classList.add('hidden');
                    document.getElementById('clearSearchBtn')?.classList.toggle('hidden', !inputEl.value.trim());
                    if (runSearchIfSearchBox) {
                        this.searchQuery = inputEl.value.trim();
                        this.activeKey = null;
                        this.loadCurrentMailbox();
                    } else {
                        inputEl.focus();
                    }
                    return;
                }

                const isMulti = mode === 'multi';
                if (inputEl.dataset.recipChip) {
                    const cleanEmails = item.kind === 'group' ? item.emails : [item.email];
                    this.appendRecipientsToField(inputEl.id, cleanEmails);
                    dd.classList.add('hidden');
                    inputEl.focus();
                    return;
                }
                if (item.kind === 'group') {
                    const joined = item.emails.join(', ');
                    inputEl.value = isMulti ? `${prefix}${joined}, ${suffix.replace(/^,\s*/, '')}` : item.emails[0];
                } else {
                    inputEl.value = isMulti ? `${prefix}${item.email}, ${suffix.replace(/^,\s*/, '')}` : item.email;
                }

                if (inputEl.id?.startsWith('as')) this.syncAdvInputClearBtn(inputEl);
                dd.classList.add('hidden');
                inputEl.focus();
            },

            // Contacts & Mail Groups Modal Operations
            scrollActiveContactGroupIntoView() {
                const chipsEl = document.getElementById('contactGroupsChipsEl');
                if (!chipsEl) return;
                if (!this.contactGroupFilter || this.contactGroupFilter === 'ALL') {
                    chipsEl.scrollTop = 0;
                    return;
                }
                const targetChip = chipsEl.querySelector(`[data-group-chip="${CSS.escape(this.contactGroupFilter)}"]`);
                if (targetChip) {
                    const targetTop = Math.max(0, targetChip.offsetTop - Math.max(8, (chipsEl.clientHeight - targetChip.offsetHeight) / 2));
                    chipsEl.scrollTo({ top: targetTop, behavior: 'smooth' });
                    targetChip.querySelector('button')?.focus({ preventScroll: true });
                }
            },

            openContactsModal(pickerTargetInputId = null, editContactId = null, initialGroupFilter = null) {
                this.contactsPickerTargetInputId = pickerTargetInputId;
                this._reopenAdvSearchAfterContactPick = Boolean(pickerTargetInputId && pickerTargetInputId.startsWith('as'));
                if (initialGroupFilter !== null) {
                    this.contactGroupFilter = initialGroupFilter;
                }
                this.closeAllPopovers();
                if (editContactId) {
                    this.editContact(editContactId);
                } else {
                    this.resetContactForm();
                }
                const statusEl = document.getElementById('contactSyncStatusText');
                if (statusEl && !this.contactSyncing) {
                    statusEl.textContent = `Auto-synced (${this.getUnifiedContactsCount()})`;
                }
                this.renderContactsModal();
                this.openModal('contactsModal');
                requestAnimationFrame(() => {
                    requestAnimationFrame(() => this.scrollActiveContactGroupIntoView());
                });
            },

            setContactGroupFilter(gid) {
                this.contactGroupFilter = gid;
                this.renderContactsModal();
                requestAnimationFrame(() => this.scrollActiveContactGroupIntoView());
            },

            saveContactGroup(e) {
                e.preventDefault();
                const name = document.getElementById('cgNameIn').value.trim();
                if (!name) return;
                if (this.getScopedContactGroups().some(g => g.name.toLowerCase() === name.toLowerCase())) {
                    this.toast('Mail group already exists for this account');
                    return;
                }
                const color = FOLDER_COLORS[this.meta.contactGroups.length % FOLDER_COLORS.length].id;
                const groupOwner = (this.accountScope && this.accountScope !== 'ALL') ? this.accountScope : 'ALL';
                this.meta.contactGroups.push({ id: 'cg_' + Date.now(), name, color, accountEmail: groupOwner });
                document.getElementById('cgNameIn').value = '';
                this.saveMeta();
                this.renderContactsModal();
                this.renderSidebar();
                this.toast(`Created Mail Group "${name}"`);
            },

            deleteContactGroup(gid) {
                const g = this.meta.contactGroups.find(x => x.id === gid);
                if (!g) return;
                this.meta.contactGroups = this.meta.contactGroups.filter(x => x.id !== gid);
                (this.meta.contacts || []).forEach(c => {
                    c.groups = (c.groups || []).filter(id => id !== gid);
                });
                if (this.contactGroupFilter === gid) this.contactGroupFilter = 'ALL';
                this._contactsDirty = true;
                this.saveMeta();
                this.renderContactsModal();
                this.renderSidebar();
            },

            emailEntireGroup(gid) {
                const g = this.meta.contactGroups.find(x => x.id === gid);
                const members = this.getUnifiedContacts().filter(c => (c.groups || []).includes(gid));
                if (!members.length) {
                    this.toast(`Add contacts to "${g?.name || 'group'}" first`);
                    return;
                }
                const cleanEmails = members.map(m => m.email.toLowerCase().trim());
                this.closeModal('contactsModal');
                if (this.contactsPickerTargetInputId) {
                    const targetId = this.contactsPickerTargetInputId;
                    if (this._reopenAdvSearchAfterContactPick) {
                        document.getElementById('advSearchPopover')?.classList.remove('hidden');
                        this._reopenAdvSearchAfterContactPick = false;
                    }
                    this.appendRecipientsToField(targetId, cleanEmails);
                    this.setRecipientFieldEditable(targetId, false);
                } else {
                    this.openCompose({ to: cleanEmails.join(', ') });
                }
            },

            resetContactForm() {
                document.getElementById('ctEditId').value = '';
                document.getElementById('ctNameIn').value = '';
                document.getElementById('ctEmailIn').value = '';
                document.getElementById('ctCompanyIn').value = '';
                document.getElementById('ctPhoneIn').value = '';
                document.getElementById('contactFormHeading').innerHTML = `<i class="ph-bold ph-user-plus text-brand-600"></i> Save New Contact`;
                this.renderContactFormGroups([]);
            },

            renderContactFormGroups(selectedIds = []) {
                const el = document.getElementById('ctFormGroupsCheckboxes');
                if (!el) return;
                el.innerHTML = this.getScopedContactGroups().map(g => {
                    const checked = selectedIds.includes(g.id);
                    return `
                        <label class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 cursor-pointer">
                            <input type="checkbox" value="${esc(g.id)}" ${checked ? 'checked' : ''} class="ct-grp-cb rounded text-brand-600">
                            <span>${esc(g.name)}</span>
                        </label>
                    `;
                }).join('') || '<span class="text-slate-400">Create a group above first</span>';
            },

            editContact(contactIdOrEmail) {
                const all = this.getUnifiedContacts();
                const c = all.find(x => x.id === contactIdOrEmail || x.email === contactIdOrEmail);
                if (!c) return;
                document.getElementById('ctEditId').value = c.id || '';
                document.getElementById('ctNameIn').value = c.name || '';
                document.getElementById('ctEmailIn').value = c.email || '';
                document.getElementById('ctCompanyIn').value = c.company || '';
                document.getElementById('ctPhoneIn').value = c.phone || '';
                document.getElementById('contactFormHeading').innerHTML = `<i class="ph-bold ph-pencil-simple text-brand-600"></i> ${c.saved ? 'Edit Saved Contact' : 'Save Mail Contact'}`;
                this.renderContactFormGroups(c.groups || []);
            },

            saveContactForm(e) {
                e.preventDefault();
                const editId = document.getElementById('ctEditId').value;
                const name = document.getElementById('ctNameIn').value.trim();
                const email = document.getElementById('ctEmailIn').value.toLowerCase().trim();
                const company = document.getElementById('ctCompanyIn').value.trim();
                const phone = document.getElementById('ctPhoneIn').value.trim();
                const groups = [...document.querySelectorAll('.ct-grp-cb:checked')].map(cb => cb.value);
                if (!email) return;

                const existingIdx = (this.meta.contacts || []).findIndex(c => c.id === editId || c.email.toLowerCase() === email);
                const prevRec = existingIdx >= 0 ? this.meta.contacts[existingIdx] : null;
                const ownerAcc = (this.accountScope && this.accountScope !== 'ALL')
                    ? this.accountScope.toLowerCase()
                    : (this.accounts[0]?.email || '').toLowerCase();
                const mergedAccs = this.mergeContactAccountsList(prevRec?.accounts, ownerAcc);
                const obj = {
                    id: prevRec ? prevRec.id : ('ct_' + Date.now()),
                    name: name || email.split('@')[0],
                    email, company, phone, groups,
                    accounts: mergedAccs
                };
                if (existingIdx >= 0) this.meta.contacts[existingIdx] = obj;
                else this.meta.contacts.unshift(obj);

                this.saveMeta();
                this.resetContactForm();
                this.renderContactsModal();
                this.renderSidebar();
                if (this.activeKey) this.renderReader();
                this.toast(`Saved contact ${obj.name}`);
            },

            deleteSavedContact(id) {
                this.meta.contacts = (this.meta.contacts || []).filter(c => c.id !== id);
                this.saveMeta();
                this.renderContactsModal();
                this.renderSidebar();
            },

            useContactInComposer(email) {
                const cleanEmail = String(email || '').toLowerCase().trim();
                this.closeModal('contactsModal');
                if (this.contactsPickerTargetInputId) {
                    const targetId = this.contactsPickerTargetInputId;
                    if (this._reopenAdvSearchAfterContactPick) {
                        document.getElementById('advSearchPopover')?.classList.remove('hidden');
                        this._reopenAdvSearchAfterContactPick = false;
                    }
                    this.appendRecipientsToField(targetId, [cleanEmail]);
                    this.setRecipientFieldEditable(targetId, false);
                    return;
                }
                this.openCompose({ to: cleanEmail });
            },

            async importGoogleContacts() {
                await this.autoSyncAllMailContacts(true);
            },

            renderContactsModal() {
                const chipsEl = document.getElementById('contactGroupsChipsEl');
                const listEl = document.getElementById('contactsDirectoryListEl');
                const scopeChip = document.getElementById('contactDirectoryScopeChip');
                if (!chipsEl || !listEl) return;

                const scopedContactsAll = this.getUnifiedContacts();
                chipsEl.innerHTML = this.getScopedContactGroups().map(g => {
                    const count = scopedContactsAll.filter(c => (c.groups || []).includes(g.id)).length;
                    const active = this.contactGroupFilter === g.id;
                    return `
                        <div data-group-chip="${esc(g.id)}" class="px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 ${active ? 'bg-brand-50 dark:bg-brand-500/20 border border-brand-400 dark:border-emerald-400 ring-1 ring-brand-400/50' : 'bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800'}">
                            <button type="button" onclick="app.setContactGroupFilter('${esc(g.id)}')" class="flex items-center gap-2 flex-1 text-left min-w-0">
                                <i class="ph-bold ph-users-three text-emerald-600"></i>
                                <span class="font-semibold truncate">${esc(g.name)}</span>
                                <span class="text-[10px] px-1.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500">${count}</span>
                            </button>
                            <div class="flex items-center gap-1 shrink-0">
                                <button type="button" onclick="app.emailEntireGroup('${esc(g.id)}')" class="px-2 py-0.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-[10px] font-semibold">Email Group</button>
                                <button type="button" onclick="app.deleteContactGroup('${esc(g.id)}')" class="p-1 text-slate-400 hover:text-rose-500"><i class="ph-bold ph-trash"></i></button>
                            </div>
                        </div>
                    `;
                }).join('');

                const activeGrp = this.getScopedContactGroups().find(g => g.id === this.contactGroupFilter);
                const scopeSuffix = this.accountScope === 'ALL' ? 'Unified' : this.accountScope;
                scopeChip.textContent = activeGrp ? `${activeGrp.name} (${scopeSuffix})` : `Contacts (${scopeSuffix})`;

                const q = (document.getElementById('contactSearchIn')?.value || '').toLowerCase().trim();
                const unified = this.getUnifiedContacts().filter(c => {
                    if (this.contactGroupFilter !== 'ALL' && !(c.groups || []).includes(this.contactGroupFilter)) return false;
                    if (!q) return true;
                    return c.name.toLowerCase().includes(q) || c.email.includes(q) || (c.company || '').toLowerCase().includes(q);
                });

                if (!unified.length) {
                    listEl.innerHTML = `<div class="py-12 text-center text-slate-400">No contacts match this view yet. Add one on the left!</div>`;
                    return;
                }

                listEl.innerHTML = unified.slice(0, 200).map(c => {
                    const grpBadges = (c.groups || []).map(gid => {
                        const g = this.meta.contactGroups.find(x => x.id === gid);
                        return g ? `<span class="text-[10px] px-1.5 py-0.2 rounded bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-medium">${esc(g.name)}</span>` : '';
                    }).join('');
                    return `
                        <div class="p-2.5 hover:bg-white dark:hover:bg-slate-900 rounded-xl flex items-center justify-between gap-2 transition-colors">
                            <div data-contact-email="${esc(c.email)}" data-contact-name="${esc(c.name)}" class="flex items-center gap-2.5 min-w-0">
                                ${renderAvatar('', c.name, c.email, PALETTE[c.email.charCodeAt(0) % PALETTE.length], 'w-8 h-8', 'rounded-full')}
                                <div class="min-w-0">
                                    <div class="flex items-center gap-1.5 flex-wrap">
                                        <span class="font-semibold text-slate-900 dark:text-white truncate">${esc(c.name)}</span>
                                        ${c.saved ? '<span class="text-[9px] px-1.5 rounded bg-brand-50 dark:bg-brand-500/15 text-brand-600 dark:text-brand-300 font-semibold">Saved</span>' : '<span class="text-[9px] px-1.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-400">From Mail</span>'}
                                        ${grpBadges}
                                    </div>
                                    <div class="text-[11px] text-slate-500 truncate">${esc(c.email)}${c.company ? ` • ${esc(c.company)}` : ''}</div>
                                </div>
                            </div>
                            <div class="flex items-center gap-1 shrink-0">
                                <button type="button" onclick="app.useContactInComposer('${esc(c.email)}','${esc(c.name)}')" class="px-2.5 py-1 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold text-[11px]">Compose</button>
                                <button type="button" onclick="app.editContact('${esc(c.id || c.email)}')" class="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium text-[11px]">${c.saved ? 'Edit / Group' : '+ Save'}</button>
                                ${c.saved ? `<button type="button" onclick="app.deleteSavedContact('${esc(c.id)}')" class="p-1 text-slate-400 hover:text-rose-500"><i class="ph-bold ph-trash"></i></button>` : ''}
                            </div>
                        </div>
                    `;
                }).join('');
            },

};
