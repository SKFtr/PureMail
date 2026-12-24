// PureMail v45 — Multi-Signatures, Snippets, Multi-Compose Dock, Drafts & Send Queue
import { doc, KEYS, GMAIL_BASE, FastDB, esc, formatInboxDateTime, formatEmailsOnly, compressImg, prepareEmailHtmlForSend, buildMimeRaw, extractPlainVisibleTextFromHtml, safeSetLocalStorage } from './shared.js?v=58';

export const signaturesComposeMethods = {
            // =====================================================================
            // GMAIL-STYLE MULTI-SIGNATURES (FIRST, SECOND, THIRD), SNIPPETS & COMPOSE
            // =====================================================================
            isMeaningfulSignatureHtml(html) {
                if (!html) return false;
                const str = String(html).trim();
                if (!str) return false;
                if (/<img\b/i.test(str)) return true;
                const plain = str.replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' ').trim();
                return plain.length > 0;
            },

            createDefaultSignatureSlots(legacyHtml = '') {
                return [
                    { id: 'sig_1', name: 'First Signature', html: legacyHtml || '' },
                    { id: 'sig_2', name: 'Second Signature', html: '' },
                    { id: 'sig_3', name: 'Third Signature', html: '' }
                ];
            },

            ensureSignatureScopeInitialized(scope) {
                const sc = scope || 'GLOBAL';
                this.meta.signatureCatalog = this.meta.signatureCatalog || {};
                this.meta.signatureDefaults = this.meta.signatureDefaults || {};

                if (!Array.isArray(this.meta.signatureCatalog[sc]) || !this.meta.signatureCatalog[sc].length) {
                    const legacy = typeof this.meta.signatures?.[sc] === 'string' ? this.meta.signatures[sc] : '';
                    this.meta.signatureCatalog[sc] = this.createDefaultSignatureSlots(legacy);
                } else {
                    // Ensure at least 3 signature options (First, Second, Third) exist if user hasn't explicitly modified
                    const cur = this.meta.signatureCatalog[sc];
                    if (cur.length === 1 && cur[0].id === 'sig_1' && !cur._customizedCount) {
                        cur.push({ id: 'sig_2', name: 'Second Signature', html: '' }, { id: 'sig_3', name: 'Third Signature', html: '' });
                    }
                }

                if (!this.meta.signatureDefaults[sc]) {
                    const autoNew = this.meta.sigPrefs?.autoNew !== false;
                    const autoReply = this.meta.sigPrefs?.autoReply !== false;
                    this.meta.signatureDefaults[sc] = {
                        newMailSigId: autoNew ? (this.meta.signatureCatalog[sc][0]?.id || 'sig_1') : 'NONE',
                        replySigId: autoReply ? (this.meta.signatureCatalog[sc][0]?.id || 'sig_1') : 'NONE'
                    };
                }
                return {
                    slots: this.meta.signatureCatalog[sc],
                    defaults: this.meta.signatureDefaults[sc]
                };
            },

            wrapSignatureHtmlBlock(sigHtml, sigId = 'sig_1', sigName = '') {
                if (!this.isMeaningfulSignatureHtml(sigHtml)) return '';
                return `<div dir="ltr" class="gmail_signature pm-signature" data-smartmail="gmail_signature" data-pm-sig="1" data-sig-id="${esc(sigId)}" data-sig-name="${esc(sigName)}" style="margin-top:14px;"><div dir="ltr">${sigHtml}</div></div>`;
            },

            resolveSignatureSlot(email, kind = 'new', explicitSigId = null) {
                const primaryScope = (email && email !== 'ALL') ? email : (this.accounts[0]?.email || 'GLOBAL');
                const { slots, defaults } = this.ensureSignatureScopeInitialized(primaryScope);

                if (explicitSigId === 'NONE') return { id: 'NONE', name: 'No signature', html: '' };
                if (explicitSigId) {
                    const exact = slots.find(s => s.id === explicitSigId);
                    if (exact && this.isMeaningfulSignatureHtml(exact.html)) return exact;
                    const globalData = this.ensureSignatureScopeInitialized('GLOBAL');
                    const globalExact = globalData.slots.find(s => s.id === explicitSigId);
                    if (globalExact && this.isMeaningfulSignatureHtml(globalExact.html)) return globalExact;
                    if (exact) return exact;
                }

                const defId = kind === 'reply' ? defaults.replySigId : defaults.newMailSigId;
                if (defId === 'NONE') return { id: 'NONE', name: 'No signature', html: '' };

                const chosen = slots.find(s => s.id === defId) || slots[0];
                if (chosen && this.isMeaningfulSignatureHtml(chosen.html)) {
                    return chosen;
                }

                // Fallback: if chosen default slot in this account is empty, check if another slot in this account has content OR check GLOBAL default
                const globalInfo = this.ensureSignatureScopeInitialized('GLOBAL');
                const globalDefId = kind === 'reply' ? globalInfo.defaults.replySigId : globalInfo.defaults.newMailSigId;
                if (globalDefId !== 'NONE') {
                    const globalChosen = globalInfo.slots.find(s => s.id === globalDefId) || globalInfo.slots.find(s => this.isMeaningfulSignatureHtml(s.html));
                    if (globalChosen && this.isMeaningfulSignatureHtml(globalChosen.html)) {
                        return globalChosen;
                    }
                }
                return chosen || { id: 'sig_1', name: 'First Signature', html: '' };
            },

            getSignatureBlockHtml(email, kind = 'new', explicitSigId = null) {
                const slot = this.resolveSignatureSlot(email, kind, explicitSigId);
                if (!slot || slot.id === 'NONE' || !this.isMeaningfulSignatureHtml(slot.html)) return '';
                return this.wrapSignatureHtmlBlock(slot.html, slot.id, slot.name);
            },

            updateComposeSigButtonLabel() {
                const lbl = document.getElementById('compSigBtnLabel');
                if (!lbl) return;
                const ed = document.getElementById('composeEditor');
                const sigEl = ed?.querySelector('[data-pm-sig]');
                if (!sigEl) {
                    lbl.textContent = 'Signature';
                    return;
                }
                const sName = sigEl.getAttribute('data-sig-name') || '';
                lbl.textContent = sName ? sName.replace(/\s+Signature$/i, '') : 'Signature';
            },

            updateInlineSigButtonLabel() {
                const lbl = document.getElementById('inlineSigBtnLabel');
                if (!lbl) return;
                const ed = document.getElementById('inlineReplyEditor');
                const sigEl = ed?.querySelector('[data-pm-sig]');
                if (!sigEl) {
                    lbl.textContent = 'Signature';
                    return;
                }
                const sName = sigEl.getAttribute('data-sig-name') || '';
                lbl.textContent = sName ? sName.replace(/\s+Signature$/i, '') : 'Signature';
            },

            toggleSignaturePickerMenu(targetKind = 'compose', triggerBtn = null) {
                const menuId = targetKind === 'compose' ? 'compSigPickerMenu' : 'inlineSigPickerMenu';
                const btnId = targetKind === 'compose' ? 'compSigPickerBtn' : 'inlineSigPickerBtn';
                const menuEl = document.getElementById(menuId);
                const btnEl = triggerBtn || document.getElementById(btnId);
                if (!menuEl) return;
                const wasHidden = menuEl.classList.contains('hidden');
                this.closeAllPopovers();
                if (!wasHidden) return;

                const email = targetKind === 'compose'
                    ? (document.getElementById('compFrom')?.value || this.accounts[0]?.email || 'GLOBAL')
                    : (this.getActiveThreadAccountEmail() || 'GLOBAL');
                const editorId = targetKind === 'compose' ? 'composeEditor' : 'inlineReplyEditor';
                const ed = document.getElementById(editorId);
                const currentSigEl = ed?.querySelector('[data-pm-sig]');
                const currentSigId = currentSigEl ? (currentSigEl.getAttribute('data-sig-id') || '') : 'NONE';

                const { slots } = this.ensureSignatureScopeInitialized(email);
                const globalInfo = email !== 'GLOBAL' ? this.ensureSignatureScopeInitialized('GLOBAL') : null;

                const slotButtons = slots.map((s, idx) => {
                    const hasContent = this.isMeaningfulSignatureHtml(s.html);
                    const plainPreview = hasContent
                        ? s.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 36)
                        : '(Empty — click Manage to write)';
                    const isSelected = currentSigId === s.id;
                    return `
                        <button type="button" onclick="app.selectSignatureInEditor('${targetKind}', '${esc(email)}', '${esc(s.id)}')" class="w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-start justify-between gap-2 transition-colors">
                            <div class="min-w-0">
                                <div class="font-semibold text-slate-800 dark:text-slate-100 truncate">${idx + 1}. ${esc(s.name)}</div>
                                <div class="text-[10.5px] ${hasContent ? 'text-slate-400' : 'italic text-amber-500'} truncate">${esc(plainPreview)}</div>
                            </div>
                            ${isSelected ? '<i class="ph-bold ph-check text-brand-600 dark:text-emerald-400 mt-0.5 shrink-0"></i>' : ''}
                        </button>
                    `;
                }).join('');

                const globalExtra = (globalInfo?.slots || []).filter(gs => this.isMeaningfulSignatureHtml(gs.html) && !slots.some(s => this.isMeaningfulSignatureHtml(s.html) && s.name === gs.name));
                const globalButtons = globalExtra.length ? `
                    <div class="px-3 pt-1.5 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 border-t border-slate-100 dark:border-slate-800 mt-1">All Accounts Signatures</div>
                    ${globalExtra.map(gs => `
                        <button type="button" onclick="app.selectSignatureInEditor('${targetKind}', 'GLOBAL', '${esc(gs.id)}')" class="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between gap-2">
                            <span class="font-medium truncate">${esc(gs.name)}</span>
                            ${currentSigId === gs.id ? '<i class="ph-bold ph-check text-brand-600 dark:text-emerald-400 shrink-0"></i>' : ''}
                        </button>
                    `).join('')}
                ` : '';

                menuEl.innerHTML = `
                    <div class="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Select Signature</div>
                    <button type="button" onclick="app.selectSignatureInEditor('${targetKind}', '${esc(email)}', 'NONE')" class="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between gap-2 font-medium text-slate-600 dark:text-slate-300">
                        <span>No signature</span>
                        ${currentSigId === 'NONE' ? '<i class="ph-bold ph-check text-brand-600 dark:text-emerald-400"></i>' : ''}
                    </button>
                    <div class="my-1 border-t border-slate-100 dark:border-slate-800"></div>
                    <div>${slotButtons}${globalButtons}</div>
                    <div class="mt-1 pt-1 border-t border-slate-100 dark:border-slate-800">
                        <button type="button" onclick="app.closeAllPopovers();app.openSignatureModal('${esc(email)}')" class="w-full px-3 py-1.5 text-left hover:bg-brand-50 dark:hover:bg-slate-800 text-brand-600 dark:text-emerald-400 font-semibold flex items-center gap-1.5">
                            <i class="ph-bold ph-gear"></i><span>Manage Signatures…</span>
                        </button>
                    </div>
                `;
                this.positionFloatingPopover(menuEl, btnEl, targetKind === 'compose', 260);
            },

            replaceEditorSignatureHtml(editorId, newSigBlockHtml) {
                const ed = document.getElementById(editorId);
                if (!ed) return;
                ed.querySelectorAll('[data-pm-sig]').forEach(el => el.remove());
                if (newSigBlockHtml) {
                    const fwdHistory = ed.querySelector('.pm-fwd-history');
                    if (fwdHistory) {
                        fwdHistory.insertAdjacentHTML('beforebegin', newSigBlockHtml);
                    } else {
                        if (!ed.innerHTML.trim()) ed.innerHTML = '<p><br></p>';
                        ed.insertAdjacentHTML('beforeend', newSigBlockHtml);
                    }
                }
            },

            selectSignatureInEditor(targetKind, scopeEmail, sigId) {
                this.closeAllPopovers();
                const editorId = targetKind === 'compose' ? 'composeEditor' : 'inlineReplyEditor';
                if (sigId === 'NONE') {
                    this.replaceEditorSignatureHtml(editorId, '');
                    if (targetKind === 'compose') {
                        this.activeComposeSigId = 'NONE';
                        this.updateComposeSigButtonLabel();
                        this.syncActiveComposeSessionFromDOM();
                    } else {
                        this.activeInlineSigId = 'NONE';
                        this.updateInlineSigButtonLabel();
                    }
                    this.toast('Signature removed from message');
                    return;
                }

                const { slots } = this.ensureSignatureScopeInitialized(scopeEmail);
                const slot = slots.find(s => s.id === sigId);
                if (!slot || !this.isMeaningfulSignatureHtml(slot.html)) {
                    this.openSignatureModal(scopeEmail, sigId);
                    this.toast(`"${slot?.name || 'Signature'}" is empty — write & save it here!`);
                    return;
                }

                const blockHtml = this.wrapSignatureHtmlBlock(slot.html, slot.id, slot.name);
                this.replaceEditorSignatureHtml(editorId, blockHtml);
                if (targetKind === 'compose') {
                    this.activeComposeSigId = slot.id;
                    this.updateComposeSigButtonLabel();
                    this.syncActiveComposeSessionFromDOM();
                } else {
                    this.activeInlineSigId = slot.id;
                    this.updateInlineSigButtonLabel();
                }
                this.toast(`Applied ${slot.name}`);
            },

            openSignatureModal(preferredScope = null, preferredSlotId = null) {
                this.closeAllPopovers();
                const composeOpen = !document.getElementById('composeModal')?.classList.contains('hidden');
                const activeCompFrom = composeOpen ? document.getElementById('compFrom')?.value : '';
                const initialScope = preferredScope
                    || activeCompFrom
                    || (this.accountScope && this.accountScope !== 'ALL' ? this.accountScope : '')
                    || this.accounts[0]?.email
                    || 'GLOBAL';

                // Deep-clone all scopes into sigStudioState working buffer so switching tabs/scopes never loses edits
                const allScopes = [...new Set([...this.accounts.map(a => a.email), 'GLOBAL'])];
                const catalogCopy = {};
                const defaultsCopy = {};
                allScopes.forEach(sc => {
                    const info = this.ensureSignatureScopeInitialized(sc);
                    catalogCopy[sc] = info.slots.map(s => ({ ...s }));
                    defaultsCopy[sc] = { ...info.defaults };
                });

                const initSlots = catalogCopy[initialScope] || this.createDefaultSignatureSlots('');
                const startSlotId = (preferredSlotId && initSlots.some(s => s.id === preferredSlotId))
                    ? preferredSlotId
                    : (defaultsCopy[initialScope]?.newMailSigId !== 'NONE' && initSlots.some(s => s.id === defaultsCopy[initialScope]?.newMailSigId)
                        ? defaultsCopy[initialScope].newMailSigId
                        : initSlots[0].id);

                this.sigStudioState = {
                    activeScope: initialScope,
                    activeSlotId: startSlotId,
                    catalog: catalogCopy,
                    defaults: defaultsCopy
                };

                const sel = document.getElementById('sigScope');
                sel.innerHTML = [
                    ...this.accounts.map(a => `<option value="${esc(a.email)}" ${a.email === initialScope ? 'selected' : ''}>${esc(a.email)}</option>`),
                    `<option value="GLOBAL" ${initialScope === 'GLOBAL' ? 'selected' : ''}>All Accounts (Default)</option>`
                ].join('');

                this.renderSignatureStudioUI(true);
                this.renderSigModalSnippets();
                this.openModal('sigModal');
            },

            syncSigStudioEditorBuffer(autoPromoteIfDefaultEmpty = false) {
                const st = this.sigStudioState;
                if (!st?.activeScope || !st?.activeSlotId) return;
                const slots = st.catalog[st.activeScope] || [];
                const activeSlot = slots.find(s => s.id === st.activeSlotId);
                const ed = document.getElementById('sigEditor');
                if (!activeSlot || !ed) return;
                const cleanHtml = ed.innerHTML.replace(/\bpm-selected-img\b/g, '').trim();
                activeSlot.html = cleanHtml;

                // If user writes into First/Second/Third signature and the current "New Email" default points to an empty slot, auto-select this slot so it works out-of-the-box!
                if (autoPromoteIfDefaultEmpty && this.isMeaningfulSignatureHtml(cleanHtml)) {
                    const defs = st.defaults[st.activeScope];
                    if (defs && defs.newMailSigId !== 'NONE') {
                        const curDefSlot = slots.find(s => s.id === defs.newMailSigId);
                        if (!curDefSlot || !this.isMeaningfulSignatureHtml(curDefSlot.html)) {
                            defs.newMailSigId = activeSlot.id;
                            const newSel = document.getElementById('sigDefaultNewSelect');
                            if (newSel) newSel.value = activeSlot.id;
                        }
                    }
                    if (defs && defs.replySigId !== 'NONE') {
                        const curRepSlot = slots.find(s => s.id === defs.replySigId);
                        if (!curRepSlot || !this.isMeaningfulSignatureHtml(curRepSlot.html)) {
                            defs.replySigId = activeSlot.id;
                            const repSel = document.getElementById('sigDefaultReplySelect');
                            if (repSel) repSel.value = activeSlot.id;
                        }
                    }
                }
            },

            renderSignatureStudioUI(loadEditorHtml = true) {
                const st = this.sigStudioState;
                const sc = st.activeScope;
                const slots = st.catalog[sc] || [];
                const defs = st.defaults[sc] || { newMailSigId: 'sig_1', replySigId: 'sig_1' };
                if (!slots.some(s => s.id === st.activeSlotId) && slots[0]) {
                    st.activeSlotId = slots[0].id;
                }
                const activeSlot = slots.find(s => s.id === st.activeSlotId) || slots[0];

                // Render First, Second, Third... slot tabs
                const tabsBar = document.getElementById('sigSlotsTabsBar');
                if (tabsBar) {
                    tabsBar.innerHTML = slots.map((s, idx) => {
                        const isAct = s.id === st.activeSlotId;
                        const hasBody = this.isMeaningfulSignatureHtml(s.html);
                        return `
                            <button type="button" onclick="app.selectSignatureSlotTab('${esc(s.id)}')" class="px-3 py-1.5 rounded-xl font-semibold text-xs inline-flex items-center gap-1.5 border transition-colors ${isAct ? 'bg-brand-600 text-white border-brand-600 shadow-sm' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-brand-400'}">
                                <span>${idx + 1}. ${esc(s.name)}</span>
                                ${hasBody ? `<span class="w-1.5 h-1.5 rounded-full ${isAct ? 'bg-white' : 'bg-emerald-500'}" title="Has content"></span>` : ''}
                            </button>
                        `;
                    }).join('');
                }

                // Render Gmail-style Default Dropdowns (For New Emails / On Reply-Forward)
                const buildDefaultOpts = (selectedId) => [
                    `<option value="NONE" ${selectedId === 'NONE' ? 'selected' : ''}>No signature</option>`,
                    ...slots.map((s, idx) => `<option value="${esc(s.id)}" ${selectedId === s.id ? 'selected' : ''}>${idx + 1}. ${esc(s.name)}</option>`)
                ].join('');
                const defNewEl = document.getElementById('sigDefaultNewSelect');
                const defRepEl = document.getElementById('sigDefaultReplySelect');
                if (defNewEl) defNewEl.innerHTML = buildDefaultOpts(defs.newMailSigId);
                if (defRepEl) defRepEl.innerHTML = buildDefaultOpts(defs.replySigId);

                const nameIn = document.getElementById('sigSlotNameIn');
                if (nameIn && activeSlot && document.activeElement !== nameIn) {
                    nameIn.value = activeSlot.name;
                }
                const delBtn = document.getElementById('sigDeleteSlotBtn');
                if (delBtn) {
                    delBtn.textContent = slots.length > 3 ? 'Delete Slot' : 'Clear Text';
                }

                if (loadEditorHtml && activeSlot) {
                    delete this.savedRanges['sigEditor'];
                    this.clearSelectedImage();
                    this.hideMediaBubble();
                    document.getElementById('sigEditor').innerHTML = activeSlot.html || '';
                }
            },

            onSigScopeChange(newScope) {
                this.syncSigStudioEditorBuffer(false);
                this.sigStudioState.activeScope = newScope;
                const slots = this.sigStudioState.catalog[newScope] || [];
                const defs = this.sigStudioState.defaults[newScope];
                this.sigStudioState.activeSlotId = (defs?.newMailSigId !== 'NONE' && slots.some(s => s.id === defs?.newMailSigId))
                    ? defs.newMailSigId
                    : (slots[0]?.id || 'sig_1');
                this.renderSignatureStudioUI(true);
            },

            selectSignatureSlotTab(slotId) {
                this.syncSigStudioEditorBuffer(false);
                this.sigStudioState.activeSlotId = slotId;
                this.renderSignatureStudioUI(true);
            },

            onSigSlotNameInput(val) {
                const st = this.sigStudioState;
                const slots = st.catalog[st.activeScope] || [];
                const activeSlot = slots.find(s => s.id === st.activeSlotId);
                if (!activeSlot) return;
                activeSlot.name = val.trim() || 'Signature';
                this.renderSignatureStudioUI(false);
            },

            onSigDefaultChange(kind, val) {
                const st = this.sigStudioState;
                const defs = st.defaults[st.activeScope];
                if (!defs) return;
                if (kind === 'new') defs.newMailSigId = val;
                else defs.replySigId = val;
            },

            addNewSignatureSlot() {
                this.syncSigStudioEditorBuffer(false);
                const st = this.sigStudioState;
                const slots = st.catalog[st.activeScope] || [];
                const ordinals = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth'];
                const nextNum = slots.length + 1;
                const label = ordinals[nextNum - 1] ? `${ordinals[nextNum - 1]} Signature` : `Signature ${nextNum}`;
                const newId = 'sig_' + Date.now().toString(36);
                slots.push({ id: newId, name: label, html: '' });
                st.activeSlotId = newId;
                this.renderSignatureStudioUI(true);
                setTimeout(() => document.getElementById('sigEditor')?.focus(), 30);
            },

            deleteActiveSignatureSlot() {
                const st = this.sigStudioState;
                const slots = st.catalog[st.activeScope] || [];
                const defs = st.defaults[st.activeScope];
                const idx = slots.findIndex(s => s.id === st.activeSlotId);
                if (idx < 0) return;
                if (slots.length <= 3) {
                    slots[idx].html = '';
                    document.getElementById('sigEditor').innerHTML = '';
                    this.renderSignatureStudioUI(false);
                    this.toast(`Cleared ${slots[idx].name}`);
                    return;
                }
                const removedId = slots[idx].id;
                slots.splice(idx, 1);
                st.activeSlotId = slots[Math.max(0, idx - 1)].id;
                if (defs.newMailSigId === removedId) defs.newMailSigId = slots[0].id;
                if (defs.replySigId === removedId) defs.replySigId = slots[0].id;
                this.renderSignatureStudioUI(true);
                this.toast('Removed signature slot');
            },

            applySigPreset(kind) {
                const sc = this.sigStudioState.activeScope || document.getElementById('sigScope').value;
                const acc = this.accounts.find(a => a.email === sc) || this.accounts[0] || { displayName: 'Your Name', email: 'you@gmail.com', photoURL: '' };
                const ed = document.getElementById('sigEditor');
                if (kind === 'exec') {
                    ed.innerHTML = `<div style="font-family:Inter,sans-serif;font-size:13px;"><strong style="font-size:14px;color:#4f46e5;">${esc(acc.displayName)}</strong><br><a href="mailto:${esc(acc.email)}" style="color:#4f46e5;">${esc(acc.email)}</a><br><span style="font-size:11px;color:#475569;">Sent via PureMail Workspace</span></div>`;
                } else if (kind === 'minimal') {
                    ed.innerHTML = `<div style="font-size:13px;">Best regards,<br><strong>${esc(acc.displayName)}</strong></div>`;
                } else {
                    const img = acc.photoURL ? `<img src="${esc(acc.photoURL)}" referrerpolicy="no-referrer" style="width:44px;height:44px;border-radius:9999px;object-fit:cover;margin-right:10px;vertical-align:middle;">` : '';
                    ed.innerHTML = `<div style="display:flex;align-items:center;gap:10px;font-size:13px;">${img}<div><strong>${esc(acc.displayName)}</strong><br><a href="mailto:${esc(acc.email)}" style="color:#4f46e5;">${esc(acc.email)}</a></div></div>`;
                }
                this.syncSigStudioEditorBuffer(true);
                this.renderSignatureStudioUI(false);
            },

            saveSignature() {
                this.clearSelectedImage();
                this.hideMediaBubble();
                this.syncSigStudioEditorBuffer(true);

                const st = this.sigStudioState;
                this.meta.signatureCatalog = {};
                this.meta.signatureDefaults = {};
                this.meta.signatures = this.meta.signatures || {};

                Object.keys(st.catalog || {}).forEach(sc => {
                    this.meta.signatureCatalog[sc] = st.catalog[sc].map(s => ({ ...s }));
                    this.meta.signatureDefaults[sc] = { ...(st.defaults[sc] || { newMailSigId: 'sig_1', replySigId: 'sig_1' }) };
                    const defNewId = this.meta.signatureDefaults[sc].newMailSigId;
                    const defSlot = this.meta.signatureCatalog[sc].find(s => s.id === defNewId) || this.meta.signatureCatalog[sc][0];
                    this.meta.signatures[sc] = defNewId === 'NONE' ? '' : (defSlot?.html || '');
                });

                const activeDefs = this.meta.signatureDefaults[st.activeScope] || { newMailSigId: 'sig_1', replySigId: 'sig_1' };
                this.meta.sigPrefs = {
                    autoNew: activeDefs.newMailSigId !== 'NONE',
                    autoReply: activeDefs.replySigId !== 'NONE'
                };
                this.meta.metaUpdatedAt = Date.now();

                // Flush immediately to localStorage, IndexedDB & Cloud Firestore so signatures never get lost
                this.saveMeta(true);

                // Live-refresh any currently open Compose editor & minimized compose sessions!
                const compModal = document.getElementById('composeModal');
                if (compModal && !compModal.classList.contains('hidden')) {
                    const fromEmail = document.getElementById('compFrom')?.value || this.accounts[0]?.email || '';
                    const isSavedDraft = Boolean(this.composeReplyMeta?.draftId || this.composeReplyMeta?.draftMessageId);
                    if (!isSavedDraft) {
                        const targetSigId = (this.activeComposeSigId && this.activeComposeSigId !== 'NONE')
                            ? this.activeComposeSigId
                            : null;
                        const updatedBlock = this.getSignatureBlockHtml(fromEmail, 'new', targetSigId);
                        this.replaceEditorSignatureHtml('composeEditor', updatedBlock);
                        const sigEl = document.getElementById('composeEditor')?.querySelector('[data-pm-sig]');
                        this.activeComposeSigId = sigEl?.getAttribute('data-sig-id') || (updatedBlock ? null : 'NONE');
                        this.updateComposeSigButtonLabel();
                        this.syncActiveComposeSessionFromDOM();
                    }
                }

                // Also update any minimized fresh (unsaved) compose sessions so restoring them has the updated signature
                this.composeSessions.forEach(sess => {
                    if (sess.id !== this.activeComposeId && !sess.replyMeta?.draftId && !sess.replyMeta?.draftMessageId) {
                        const doc = new DOMParser().parseFromString(sess.bodyHtml || '<p><br></p>', 'text/html');
                        doc.querySelectorAll('[data-pm-sig]').forEach(el => el.remove());
                        const freshSig = this.getSignatureBlockHtml(sess.fromEmail, 'new', sess.sigId !== 'NONE' ? sess.sigId : null);
                        sess.bodyHtml = (doc.body.innerHTML || '<p><br></p>') + freshSig;
                    }
                });

                // Live-refresh Inline Reply editor if open
                if (this.activeKey && this.inlineReplyState?.open) {
                    const inlineEd = document.getElementById('inlineReplyEditor');
                    if (inlineEd && (inlineEd.querySelector('[data-pm-sig]') || !inlineEd.innerText.trim())) {
                        const replyEmail = this.getActiveThreadAccountEmail();
                        const updatedReplyBlock = this.getSignatureBlockHtml(replyEmail, 'reply', this.activeInlineSigId !== 'NONE' ? this.activeInlineSigId : null);
                        this.replaceEditorSignatureHtml('inlineReplyEditor', updatedReplyBlock);
                    }
                }

                this.closeModal('sigModal');
                this.toast('Signatures saved & updated for Compose');
            },

            saveSnippetFromSigModal() {
                const activeSc = this.sigStudioState?.activeScope || this.accountScope || 'ALL';
                const accEmail = activeSc === 'GLOBAL' ? 'ALL' : activeSc;
                const title = document.getElementById('snippetNameIn').value.trim() || `Snippet ${this.meta.snippets.length + 1}`;
                const html = document.getElementById('sigEditor').innerHTML.trim();
                if (!html) { this.toast('Write text or add an image first'); return; }
                this.meta.snippets.push({ id: 'sn_' + Date.now(), title, html, accountEmail: accEmail });
                document.getElementById('snippetNameIn').value = '';
                this.saveMeta();
                this.renderSigModalSnippets();
                this.renderSnippetBars();
                this.toast(`Saved snippet "${title}"`);
            },

            saveCurrentComposeSnippet() {
                const html = document.getElementById('composeEditor').innerHTML.trim();
                if (!html) { this.toast('Write content in Compose first'); return; }
                const sub = document.getElementById('compSubject').value.trim();
                const fromEmail = document.getElementById('compFrom')?.value || (this.accountScope !== 'ALL' ? this.accountScope : 'ALL');
                const title = sub ? sub.slice(0, 22) : `Template ${this.meta.snippets.length + 1}`;
                this.meta.snippets.push({ id: 'sn_' + Date.now(), title, html, accountEmail: fromEmail });
                this.saveMeta();
                this.renderSnippetBars();
                this.toast(`Saved "${title}" to 1-click snippets`);
            },

            deleteSnippet(id) {
                this.meta.snippets = this.meta.snippets.filter(s => s.id !== id);
                this.saveMeta();
                this.renderSigModalSnippets();
                this.renderSnippetBars();
            },

            renderSigModalSnippets() {
                const el = document.getElementById('sigSnippetsList');
                if (!el) return;
                const sigSc = this.sigStudioState?.activeScope;
                const list = (!sigSc || sigSc === 'GLOBAL') ? (this.meta.snippets || []) : this.getScopedSnippets(sigSc);
                el.innerHTML = list.map(s => `
                    <div class="p-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2">
                        <span class="truncate font-medium">${esc(s.title)}</span>
                        <button type="button" onclick="app.deleteSnippet('${esc(s.id)}')" class="text-slate-400 hover:text-rose-500"><i class="ph-bold ph-trash"></i></button>
                    </div>
                `).join('');
            },

            renderSnippetBars() {
                const compScope = document.getElementById('compFrom')?.value || this.accountScope;
                const inlineScope = this.getActiveThreadAccountEmail() || this.accountScope;
                const makeBtns = (editorId, sc) => this.getScopedSnippets(sc).map(s => `
                    <button type="button" onclick="app.insertSnippet('${esc(s.id)}','${editorId}')" class="px-2 py-0.5 rounded bg-brand-50 dark:bg-brand-500/15 text-brand-700 dark:text-brand-300 text-[11px] font-medium whitespace-nowrap">${esc(s.title)}</button>
                `).join('');
                const cBar = document.getElementById('composeSnippetsBar');
                const iBar = document.getElementById('inlineSnippetsBar');
                if (cBar) cBar.innerHTML = makeBtns('composeEditor', compScope);
                if (iBar) iBar.innerHTML = makeBtns('inlineReplyEditor', inlineScope);
            },

            insertSnippet(id, editorId) {
                const sn = this.meta.snippets.find(s => s.id === id);
                if (!sn) return;
                const ed = document.getElementById(editorId);
                ed.innerHTML = sn.html + ed.innerHTML;
                ed.focus();
            },

            fmt(editorId, cmd) {
                const ed = document.getElementById(editorId);
                if (!ed) return;
                let range = this.restoreEditorSelection(editorId);
                const sel = window.getSelection();

                // Prevent list/formatting commands from accidentally mutating the signature or forwarded history block if cursor wasn't placed in body
                if (range) {
                    const anc = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
                    if (anc?.closest?.('[data-pm-sig], .pm-fwd-history')) {
                        const safeRange = this.ensureEditableBodyRange(ed);
                        if (safeRange && sel) {
                            sel.removeAllRanges();
                            sel.addRange(safeRange);
                            range = safeRange;
                        }
                    }
                }

                if (cmd === 'insertUnorderedList' || cmd === 'insertOrderedList') {
                    const listTag = cmd === 'insertOrderedList' ? 'OL' : 'UL';
                    const getClosestList = () => {
                        if (!sel || !sel.rangeCount) return null;
                        const n = sel.anchorNode;
                        const el = n ? (n.nodeType === 1 ? n : n.parentElement) : null;
                        const found = el?.closest?.('ul, ol');
                        return (found && ed.contains(found)) ? found : null;
                    };
                    const wasInTargetList = getClosestList()?.tagName === listTag;
                    document.execCommand(cmd, false, null);

                    // Fallback if browser execCommand didn't create list on an empty/bare block
                    if (!wasInTargetList && getClosestList()?.tagName !== listTag && sel && sel.rangeCount) {
                        const curRange = sel.getRangeAt(0);
                        const listEl = document.createElement(listTag.toLowerCase());
                        const li = document.createElement('li');
                        if (!curRange.collapsed) {
                            li.appendChild(curRange.extractContents());
                        } else {
                            li.innerHTML = '<br>';
                        }
                        listEl.appendChild(li);
                        curRange.insertNode(listEl);
                        const caret = document.createRange();
                        caret.selectNodeContents(li);
                        caret.collapse(li.textContent.length > 0 ? false : true);
                        sel.removeAllRanges();
                        sel.addRange(caret);
                    }
                } else if (cmd === 'removeFormat') {
                    document.execCommand('removeFormat', false, null);
                    if (sel && sel.rangeCount && !sel.getRangeAt(0).collapsed) {
                        const r = sel.getRangeAt(0);
                        ed.querySelectorAll('[data-pm-color], [data-pm-fontsize], [style*="color"], [style*="font-size"]').forEach(el => {
                            if (r.intersectsNode(el)) {
                                el.style.color = '';
                                el.style.removeProperty('--pm-fg');
                                el.style.fontSize = '';
                                el.removeAttribute('data-pm-color');
                                el.removeAttribute('data-pm-fontsize');
                            }
                        });
                    }
                    this.refreshEditorToolbarReadout(editorId);
                } else {
                    document.execCommand(cmd, false, null);
                }

                this.saveEditorSelection(editorId);
                this.syncEditorContentBuffer(editorId);
            },

            async insertInlineImg(event, editorId) {
                const f = event.target.files?.[0];
                if (!f) return;
                try {
                    const dataUrl = await compressImg(f, 540);
                    this.insertImageElementAtCursor(editorId, dataUrl);
                } catch (_) { this.toast('Could not process image'); }
                event.target.value = '';
            },

            openCompose(prefill = {}) {
                const modal = document.getElementById('composeModal');
                const isCurrentlyOpen = Boolean(this.activeComposeId && modal && !modal.classList.contains('hidden'));

                // 1. If a compose window is already open, save & auto-minimize it so it stays right beside the new compose!
                if (isCurrentlyOpen) {
                    this.syncActiveComposeSessionFromDOM();
                    // If clicking Edit Draft on the exact same draft already open, just focus it
                    if ((prefill.draftId && this.composeReplyMeta?.draftId === prefill.draftId) ||
                        (prefill.compositeKey && this.composeReplyMeta?.compositeKey === prefill.compositeKey)) {
                        document.getElementById('composeEditor')?.focus();
                        return;
                    }
                    if (!this.minimizedComposes.includes(this.activeComposeId)) {
                        this.minimizedComposes.push(this.activeComposeId);
                    }
                    // Un-maximize so both the minimized previous compose and new compose appear side-by-side at the bottom
                    if (this.composeMaximized) {
                        this.composeMaximized = false;
                    }
                }

                // 2. If opening a specific Gmail draft that is already minimized in the dock, restore that session instead of duplicating
                if (prefill.draftId || prefill.compositeKey) {
                    const existingSess = this.composeSessions.find(s =>
                        (prefill.draftId && s.replyMeta?.draftId === prefill.draftId) ||
                        (prefill.compositeKey && s.replyMeta?.compositeKey === prefill.compositeKey)
                    );
                    if (existingSess) {
                        this.minimizedComposes = this.minimizedComposes.filter(id => id !== existingSess.id);
                        this.activeComposeId = existingSess.id;
                        this.loadComposeSessionIntoDOM(existingSess, Boolean(prefill.focusBody));
                        return;
                    }
                }

                // 3. Create a brand-new compose session and open it beside any minimized compose(s)
                const defaultFrom = prefill.fromEmail || (this.accountScope !== 'ALL' ? this.accountScope : this.accounts[0]?.email) || '';
                const resolvedDefaultSig = prefill.bodyHtml !== undefined ? null : this.resolveSignatureSlot(defaultFrom, 'new');
                const freshSigHtml = prefill.bodyHtml !== undefined
                    ? ''
                    : (resolvedDefaultSig && resolvedDefaultSig.id !== 'NONE' ? this.wrapSignatureHtmlBlock(resolvedDefaultSig.html, resolvedDefaultSig.id, resolvedDefaultSig.name) : '');
                const newId = 'cmp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
                const newSession = {
                    id: newId,
                    fromEmail: defaultFrom,
                    to: formatEmailsOnly(prefill.to || ''),
                    cc: formatEmailsOnly(prefill.cc || ''),
                    bcc: formatEmailsOnly(prefill.bcc || ''),
                    subject: prefill.subject || '',
                    sigId: resolvedDefaultSig?.id || null,
                    bodyHtml: prefill.bodyHtml ?? `<p><br></p>${freshSigHtml}`,
                    attachments: prefill.attachments ? [...prefill.attachments] : [],
                    fwdChain: prefill.fwdChain || null,
                    replyMeta: {
                        threadId: prefill.threadId || null,
                        draftId: prefill.draftId || null,
                        draftMessageId: prefill.draftMessageId || null,
                        compositeKey: prefill.compositeKey || null,
                        inReplyTo: prefill.inReplyTo || '',
                        references: prefill.references || '',
                        quotedReplyHtml: prefill.quotedReplyHtml || ''
                    }
                };
                this.composeSessions.push(newSession);
                this.activeComposeId = newId;
                this.loadComposeSessionIntoDOM(newSession, Boolean(prefill.focusBody));
            },

            onComposeFromAccountChange() {
                const fromEmail = document.getElementById('compFrom').value;
                this.activeComposeSigId = null;
                this.refreshComposeSignature(fromEmail);
            },

            refreshComposeSignature(overrideEmail = null) {
                const fromEmail = overrideEmail || document.getElementById('compFrom')?.value || this.accounts[0]?.email || '';
                const sigHtml = this.getSignatureBlockHtml(fromEmail, 'new', this.activeComposeSigId);
                this.replaceEditorSignatureHtml('composeEditor', sigHtml);
                const sigEl = document.getElementById('composeEditor')?.querySelector('[data-pm-sig]');
                this.activeComposeSigId = sigEl?.getAttribute('data-sig-id') || (sigHtml ? null : 'NONE');
                this.updateComposeSigButtonLabel();
                this.syncActiveComposeSessionFromDOM();
            },

            insertPresetTemplate(kind) {
                const today = new Date().toLocaleDateString([], { month: 'short', day: 'numeric' });
                const sub = document.getElementById('compSubject');
                const ed = document.getElementById('composeEditor');
                const sig = this.getSignatureBlockHtml(document.getElementById('compFrom').value, 'new');
                if (kind === 'standup') {
                    sub.value = `Daily Work Update — ${today}`;
                    ed.innerHTML = `<p>Hi Team,</p><ul><li><strong>Yesterday:</strong> Completed priority deliverables.</li><li><strong>Today:</strong> Advancing sprint tasks &amp; reviews.</li><li><strong>Blockers:</strong> None.</li></ul>${sig}`;
                } else {
                    sub.value = `Follow-up & Next Steps — ${today}`;
                    ed.innerHTML = `<p>Hi,</p><p>Following up on our discussion — here are the agreed action items and owners:</p><ol><li>Action item 1</li><li>Action item 2</li></ol>${sig}`;
                }
                this.updateComposeTitle();
            },

            attachFiles(event) {
                const files = Array.from(event.target.files || []);
                files.forEach(f => {
                    const r = new FileReader();
                    r.onload = () => {
                        const b64 = String(r.result).split(',')[1] || '';
                        const kb = Math.max(1, Math.round(f.size / 1024));
                        this.composeAtts.push({
                            name: f.name,
                            size: kb > 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`,
                            mimeType: f.type || 'application/octet-stream',
                            base64Data: b64
                        });
                        this.renderCompAtts();
                    };
                    r.readAsDataURL(f);
                });
                event.target.value = '';
            },

            renderCompAtts() {
                document.getElementById('compAttList').innerHTML = this.composeAtts.map((a, i) => `
                    <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
                        <i class="ph ph-paperclip text-brand-600"></i>
                        <button type="button" onclick="app.previewDraftAttachment('compose', ${i})" class="truncate max-w-[150px] font-medium hover:underline text-left" title="Click to preview attachment">${esc(a.name)}</button>
                        <span class="text-[10px] text-slate-400">(${esc(a.size || '')})</span>
                        <button type="button" onclick="app.previewDraftAttachment('compose', ${i})" class="px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-semibold" title="Show in separate window">Show</button>
                        <button type="button" onclick="app.composeAtts.splice(${i},1);app.renderCompAtts()" class="text-slate-400 hover:text-rose-500 ml-0.5" title="Remove"><i class="ph-bold ph-x text-[10px]"></i></button>
                    </span>
                `).join('');
                this.syncActiveComposeSessionFromDOM();
            },

            closeCompose() {
                if (this.activeComposeId) {
                    const closingId = this.activeComposeId;
                    this.composeSessions = this.composeSessions.filter(s => s.id !== closingId);
                    this.minimizedComposes = this.minimizedComposes.filter(id => id !== closingId);
                    this.activeComposeId = null;
                }
                this.composeMaximized = false;
                this.resetComposeDOM();
                document.getElementById('acDropdown')?.classList.add('hidden');
                document.getElementById('composeModal')?.classList.add('hidden');
                this.syncComposeModalLayout();
                this.renderMinimizedDock();
            },

            async syncAccountDraftIds(email) {
                try {
                    const res = await this.gmailReq(email, '/drafts?maxResults=500&includeSpamTrash=false');
                    (res.drafts || []).forEach(d => {
                        if (!d?.id) return;
                        if (d.message?.id) this.draftIdMap.set(`${email}::msg::${d.message.id}`, d.id);
                        if (d.message?.threadId) this.draftIdMap.set(`${email}::thread::${d.message.threadId}`, d.id);
                    });
                } catch (_) {}
            },

            async resolveGmailDraftId(email, messageId = null, threadId = null) {
                if (messageId && this.draftIdMap.has(`${email}::msg::${messageId}`)) {
                    return this.draftIdMap.get(`${email}::msg::${messageId}`);
                }
                if (threadId && this.draftIdMap.has(`${email}::thread::${threadId}`)) {
                    return this.draftIdMap.get(`${email}::thread::${threadId}`);
                }
                await this.syncAccountDraftIds(email);
                if (messageId && this.draftIdMap.has(`${email}::msg::${messageId}`)) {
                    return this.draftIdMap.get(`${email}::msg::${messageId}`);
                }
                if (threadId && this.draftIdMap.has(`${email}::thread::${threadId}`)) {
                    return this.draftIdMap.get(`${email}::thread::${threadId}`);
                }
                return null;
            },

            unwrapDraftBodyForEditor(rawBodyHtml) {
                if (!rawBodyHtml) return '<p><br></p>';
                try {
                    const doc = new DOMParser().parseFromString(rawBodyHtml, 'text/html');
                    const innerWrap = doc.querySelector('.gmail-html-body');
                    const targetEl = innerWrap || doc.body;
                    if (targetEl.children.length === 1 && targetEl.firstElementChild.classList.contains('whitespace-pre-wrap')) {
                        const txt = targetEl.firstElementChild.textContent || '';
                        return txt.split(/\n\n+/).map(p => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('') || '<p><br></p>';
                    }
                    // Restore data-pm-sig marker on saved gmail_signature blocks & strip invisible anti-trim tokens when re-editing drafts
                    targetEl.querySelectorAll('.gmail_signature, [data-smartmail="gmail_signature"]').forEach(sigEl => {
                        sigEl.setAttribute('data-pm-sig', '1');
                        sigEl.classList.add('pm-signature');
                        sigEl.querySelectorAll('span[style*="mso-hide:all"]').forEach(sp => {
                            if (!(sp.textContent || '').replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').trim()) sp.remove();
                        });
                    });
                    const htmlStr = targetEl.innerHTML.replace(/[\u200C\u2060]/g, '').trim();
                    if (!htmlStr || htmlStr === '<p class="italic text-slate-400">(No content)</p>') return '<p><br></p>';
                    return htmlStr;
                } catch (_) {
                    return rawBodyHtml;
                }
            },

            invalidateDraftCaches(email) {
                ['ALL', email].forEach(sc => {
                    this.completedViews.delete(this.getViewCacheKey(sc, 'drafts', 'ALL', ''));
                    this.completedViews.delete(this.getViewCacheKey(sc, 'allmail', 'ALL', ''));
                });
            },

            async hydrateAttachmentsList(atts, fallbackEmail) {
                if (!Array.isArray(atts) || !atts.length) return [];
                const hydrated = await Promise.all(atts.map(a => this.hydrateAttachmentBase64(a?.sourceAccountEmail || fallbackEmail, a)));
                return hydrated.filter(a => a && a.base64Data);
            },

            async saveComposeAsDraft() {
                const fromEmail = document.getElementById('compFrom').value;
                const acc = this.accounts.find(a => a.email === fromEmail) || this.accounts[0];
                if (!acc) return;
                const toVal = this.getRecipientFieldValue('compTo');
                const ccVal = this.getRecipientFieldValue('compCc');
                const bccVal = this.getRecipientFieldValue('compBcc');
                const subjVal = document.getElementById('compSubject').value.trim();
                const bodyHtmlVal = document.getElementById('composeEditor').innerHTML.trim();
                const rawAttsCopy = [...this.composeAtts];
                const metaSnap = { ...(this.composeReplyMeta || {}) };

                // 0ms Instant UI close & feedback
                this.closeCompose();
                this.toast(metaSnap.draftId || metaSnap.draftMessageId ? 'Updating draft…' : 'Saving draft…');

                const attsCopy = await this.hydrateAttachmentsList(rawAttsCopy, acc.email);

                const raw = buildMimeRaw({
                    fromEmail: acc.email,
                    fromName: acc.displayName,
                    to: toVal,
                    cc: ccVal,
                    bcc: bccVal,
                    subject: subjVal,
                    htmlBody: bodyHtmlVal,
                    quotedReplyHtml: metaSnap.quotedReplyHtml || '',
                    inReplyTo: metaSnap.inReplyTo || '',
                    references: metaSnap.references || '',
                    attachments: attsCopy
                });

                try {
                    let draftId = metaSnap.draftId || null;
                    if (!draftId && (metaSnap.draftMessageId || metaSnap.threadId)) {
                        draftId = await this.resolveGmailDraftId(acc.email, metaSnap.draftMessageId, metaSnap.threadId);
                    }
                    const msgObj = { raw, ...(metaSnap.threadId ? { threadId: metaSnap.threadId } : {}) };
                    let savedResp = null;
                    if (draftId) {
                        savedResp = await this.gmailReq(acc.email, `/drafts/${encodeURIComponent(draftId)}`, {
                            method: 'PUT',
                            body: JSON.stringify({ id: draftId, message: msgObj })
                        }).catch(async () => {
                            return await this.gmailReq(acc.email, '/drafts', { method: 'POST', body: JSON.stringify({ message: msgObj }) });
                        });
                    } else {
                        savedResp = await this.gmailReq(acc.email, '/drafts', { method: 'POST', body: JSON.stringify({ message: msgObj }) });
                    }

                    if (savedResp?.id) {
                        if (savedResp.message?.id) this.draftIdMap.set(`${acc.email}::msg::${savedResp.message.id}`, savedResp.id);
                        if (savedResp.message?.threadId) this.draftIdMap.set(`${acc.email}::thread::${savedResp.message.threadId}`, savedResp.id);
                    }

                    const updatedThreadId = savedResp?.message?.threadId || metaSnap.threadId;
                    this.invalidateDraftCaches(acc.email);
                    this.toast(draftId ? 'Draft updated in Gmail' : 'Saved to Gmail Drafts');

                    if (updatedThreadId) {
                        const refreshed = await this.fetchThreadSummary(acc.email, updatedThreadId, 'full', true).catch(() => null);
                        if (refreshed) {
                            if (this.currentFolder === 'drafts' && (this.accountScope === 'ALL' || this.accountScope === acc.email)) {
                                const rest = this.threads.filter(x => x.compositeKey !== refreshed.compositeKey);
                                this.threads = [refreshed, ...rest].sort((a, b) => b.lastDate - a.lastDate);
                                this.renderThreadList();
                            }
                            if (this.activeKey === refreshed.compositeKey) {
                                this.renderReader();
                            }
                        }
                    }
                } catch (err) { this.toast(`Save draft failed: ${err.message}`); }
            },

            async editDraftThread(compositeKey, specificMsgId = null) {
                let t = this.threads.find(x => x.compositeKey === compositeKey) || this.threadCache.get(compositeKey);
                if (!t) return;

                const pickDraftMsg = (th) => (specificMsgId && th.messages?.find(m => m.id === specificMsgId))
                    || [...(th.messages || [])].reverse().find(m => m.isDraft)
                    || th.messages?.[th.messages.length - 1]
                    || {};

                const cachedMsg = pickDraftMsg(t);
                const cachedDraftId = this.draftIdMap.get(`${t.accountEmail}::msg::${cachedMsg.id}`)
                    || this.draftIdMap.get(`${t.accountEmail}::thread::${t.id}`)
                    || null;
                const initRawSub = (cachedMsg.subject || t.subject || '').trim();
                const initSub = (initRawSub === '(No Subject)' || initRawSub === '(Draft)') ? '' : initRawSub;
                const initBodyHtml = (t.fullLoaded && t.schemaV === 2)
                    ? this.unwrapDraftBodyForEditor(cachedMsg.bodyHtml)
                    : (cachedMsg.snippet ? `<p>${esc(cachedMsg.snippet)}</p>` : '<p><br></p>');

                // 0ms Instant Compose Open using cached draft metadata!
                this.openCompose({
                    fromEmail: t.accountEmail,
                    to: formatEmailsOnly(cachedMsg.to || ''),
                    cc: formatEmailsOnly(cachedMsg.cc || ''),
                    bcc: formatEmailsOnly(cachedMsg.bcc || ''),
                    subject: initSub,
                    bodyHtml: initBodyHtml,
                    attachments: [],
                    threadId: t.id,
                    draftId: cachedDraftId,
                    draftMessageId: cachedMsg.id || null,
                    compositeKey: t.compositeKey,
                    inReplyTo: cachedMsg.inReplyToHeader || '',
                    references: cachedMsg.referencesHeader || '',
                    focusBody: Boolean(cachedMsg.to)
                });
                const openedSessId = this.activeComposeId;

                // Hydrate full HTML body, Gmail draftId & attachments in parallel in the background
                (async () => {
                    const [freshT, resolvedId] = await Promise.all([
                        (!t.fullLoaded || t.schemaV !== 2)
                            ? this.fetchThreadSummary(t.accountEmail, t.id, 'full', true).catch(() => t)
                            : Promise.resolve(t),
                        cachedDraftId
                            ? Promise.resolve(cachedDraftId)
                            : this.resolveGmailDraftId(t.accountEmail, cachedMsg.id, t.id)
                    ]);
                    const fullT = freshT || t;
                    const fullMsg = pickDraftMsg(fullT);
                    const finalDraftId = resolvedId || this.draftIdMap.get(`${t.accountEmail}::msg::${fullMsg.id}`) || null;

                    const rawAtts = (fullMsg.attachments || []).filter(a => !a.usedInline);
                    const hydratedAtts = await Promise.all(rawAtts.map(async (a) => {
                        try {
                            const fullA = await this.hydrateAttachmentBase64(t.accountEmail, a);
                            return fullA?.base64Data
                                ? { name: fullA.name, size: fullA.size, mimeType: fullA.mimeType, base64Data: fullA.base64Data }
                                : null;
                        } catch (_) { return null; }
                    }));
                    const validAtts = hydratedAtts.filter(Boolean);
                    const fullCleanBody = this.unwrapDraftBodyForEditor(fullMsg.bodyHtml);

                    const sess = this.composeSessions.find(s => s.id === openedSessId);
                    if (!sess) return;
                    sess.replyMeta = {
                        ...sess.replyMeta,
                        draftId: finalDraftId,
                        draftMessageId: fullMsg.id || sess.replyMeta?.draftMessageId || null,
                        inReplyTo: fullMsg.inReplyToHeader || sess.replyMeta?.inReplyTo || '',
                        references: fullMsg.referencesHeader || sess.replyMeta?.references || ''
                    };
                    if (validAtts.length && !sess.attachments?.length) sess.attachments = validAtts;

                    if (this.activeComposeId === openedSessId) {
                        this.composeReplyMeta = { ...sess.replyMeta };
                        if (!t.fullLoaded || t.schemaV !== 2) {
                            const ed = document.getElementById('composeEditor');
                            if (ed && ed.innerHTML.trim() === initBodyHtml.trim()) {
                                ed.innerHTML = fullCleanBody;
                                sess.bodyHtml = fullCleanBody;
                            }
                        }
                        if (validAtts.length && !this.composeAtts.length) {
                            this.composeAtts = validAtts;
                            this.renderCompAtts();
                        }
                        this.updateComposeTitle();
                    } else {
                        sess.bodyHtml = fullCleanBody;
                    }
                })();
            },

            async resumeDraftFromReader() {
                if (!this.activeKey) return;
                await this.editDraftThread(this.activeKey);
            },

            async discardDraftThread(compositeKey, specificMsgId = null) {
                const t = this.threads.find(x => x.compositeKey === compositeKey) || this.threadCache.get(compositeKey);
                if (!t) return;
                const draftMsg = (specificMsgId && t.messages?.find(m => m.id === specificMsgId))
                    || [...(t.messages || [])].reverse().find(m => m.isDraft)
                    || t.messages?.[t.messages.length - 1];

                this.confirm('Discard Draft?', `Permanently discard draft "${t.subject || '(No Subject)'}"?`, () => {
                    const accEmail = t.accountEmail;
                    const tid = t.id;
                    const dMsgId = draftMsg?.id || null;
                    const isMultiMsg = (t.messages?.length || 0) > 1 && this.currentFolder !== 'drafts';

                    // 0ms Instant UI removal
                    if (this.composeReplyMeta?.compositeKey === compositeKey) {
                        this.closeCompose();
                    }
                    const dockedMatching = this.composeSessions.filter(s => s.replyMeta?.compositeKey === compositeKey).map(s => s.id);
                    if (dockedMatching.length) {
                        this.composeSessions = this.composeSessions.filter(s => !dockedMatching.includes(s.id));
                        this.minimizedComposes = this.minimizedComposes.filter(id => !dockedMatching.includes(id));
                    }

                    this.invalidateDraftCaches(accEmail);
                    if (!isMultiMsg) {
                        this.purgeThreadLocally(compositeKey);
                    } else if (dMsgId) {
                        t.messages = t.messages.filter(m => m.id !== dMsgId);
                        t.isDraft = t.messages.some(m => m.isDraft);
                    }
                    this.updateSplitPaneLayout();
                    this.renderThreadList();
                    this.renderMinimizedDock();
                    if (this.activeKey) this.renderReader();
                    this.schedulePersistFastCache();
                    this.toast('Draft discarded');

                    // Background Gmail API delete
                    (async () => {
                        try {
                            const draftId = await this.resolveGmailDraftId(accEmail, dMsgId, tid);
                            if (draftId) {
                                await this.gmailReq(accEmail, `/drafts/${encodeURIComponent(draftId)}`, { method: 'DELETE' });
                                if (dMsgId) this.draftIdMap.delete(`${accEmail}::msg::${dMsgId}`);
                                this.draftIdMap.delete(`${accEmail}::thread::${tid}`);
                            } else if (dMsgId && isMultiMsg) {
                                await this.gmailReq(accEmail, `/messages/${encodeURIComponent(dMsgId)}`, { method: 'DELETE' });
                            } else {
                                await this.gmailReq(accEmail, `/threads/${encodeURIComponent(tid)}`, { method: 'DELETE' });
                            }
                        } catch (err) {
                            this.toast(`Discard draft failed: ${err.message}`);
                        }
                    })();
                });
            },

            discardActiveDraftFromReader() {
                if (this.activeKey) this.discardDraftThread(this.activeKey);
            },

            async discardComposeDraft() {
                const draftId = this.composeReplyMeta?.draftId;
                const draftMsgId = this.composeReplyMeta?.draftMessageId;
                const threadId = this.composeReplyMeta?.threadId;
                const ck = this.composeReplyMeta?.compositeKey;
                const fromEmail = document.getElementById('compFrom')?.value || this.accounts[0]?.email;

                // Immediately close & completely wipe Compose so previous words never persist!
                this.closeCompose();

                if (draftId || draftMsgId) {
                    this.invalidateDraftCaches(fromEmail);
                    if (ck && (this.currentFolder === 'drafts' || (this.threadCache.get(ck)?.messages?.length || 0) <= 1)) {
                        this.purgeThreadLocally(ck);
                    } else if (ck && threadId) {
                        this.threadCache.delete(ck);
                    }
                    this.updateSplitPaneLayout();
                    this.renderThreadList();
                    if (this.activeKey) this.renderReader();
                    this.toast('Draft discarded');

                    (async () => {
                        try {
                            const resolvedId = draftId || await this.resolveGmailDraftId(fromEmail, draftMsgId, threadId);
                            if (resolvedId) {
                                await this.gmailReq(fromEmail, `/drafts/${encodeURIComponent(resolvedId)}`, { method: 'DELETE' });
                            } else if (draftMsgId) {
                                await this.gmailReq(fromEmail, `/messages/${encodeURIComponent(draftMsgId)}`, { method: 'DELETE' });
                            }
                        } catch (err) {
                            this.toast(`Discard failed: ${err.message}`);
                        }
                    })();
                    return;
                }
                this.toast('Draft discarded');
            },

            buildComposePayload() {
                const fromEmail = document.getElementById('compFrom').value;
                const acc = this.accounts.find(a => a.email === fromEmail) || this.accounts[0];
                const to = this.getRecipientFieldValue('compTo');
                if (!to) { this.toast('Add at least one recipient in To'); return null; }
                return {
                    fromEmail: acc.email,
                    fromName: acc.displayName,
                    to,
                    cc: this.getRecipientFieldValue('compCc'),
                    bcc: this.getRecipientFieldValue('compBcc'),
                    subject: document.getElementById('compSubject').value.trim() || '(No Subject)',
                    htmlBody: document.getElementById('composeEditor').innerHTML.trim(),
                    attachments: [...this.composeAtts],
                    threadId: this.composeReplyMeta?.threadId || null,
                    draftId: this.composeReplyMeta?.draftId || null,
                    draftMessageId: this.composeReplyMeta?.draftMessageId || null,
                    compositeKey: this.composeReplyMeta?.compositeKey || null,
                    inReplyTo: this.composeReplyMeta?.inReplyTo || '',
                    references: this.composeReplyMeta?.references || '',
                    quotedReplyHtml: this.composeReplyMeta?.quotedReplyHtml || ''
                };
            },

            async sendCompose() {
                const payload = this.buildComposePayload();
                if (!payload) return;
                this.closeCompose();
                if (payload.attachments?.some(a => !a.base64Data)) {
                    payload.attachments = await this.hydrateAttachmentsList(payload.attachments, payload.fromEmail);
                }
                this.queueSendWithUndo(payload);
            },

            threadHasSentMessage(t) {
                if (!t) return false;
                if ((t.labelIds || []).includes('SENT')) return true;
                return Boolean(t.messages?.some(m =>
                    (m.labelIds || []).includes('SENT') ||
                    (m.senderEmail && t.accountEmail && m.senderEmail.toLowerCase() === t.accountEmail.toLowerCase() && !m.isDraft)
                ));
            },

            replaceThreadEverywhere(updatedThread) {
                if (!updatedThread?.compositeKey) return;
                const ck = updatedThread.compositeKey;
                const hasSent = this.threadHasSentMessage(updatedThread);
                if (hasSent && !(updatedThread.labelIds || []).includes('SENT')) {
                    updatedThread.labelIds = [...(updatedThread.labelIds || []), 'SENT'];
                }
                this.threadCache.set(ck, updatedThread);

                const lbls = updatedThread.labelIds || [];
                const inTrashOrSpam = Boolean(updatedThread.inTrash || updatedThread.inSpam || lbls.includes('TRASH') || lbls.includes('SPAM'));

                const idx = this.threads.findIndex(x => x.compositeKey === ck);
                if (idx >= 0) {
                    this.threads[idx] = updatedThread;
                    if (!this.searchQuery || this.searchSortBy === 'date') {
                        this.threads.sort((a, b) => b.lastDate - a.lastDate);
                    }
                } else if (!this.searchQuery && (this.accountScope === 'ALL' || this.accountScope === updatedThread.accountEmail)) {
                    const belongs =
                        (this.currentFolder === 'inbox' && lbls.includes('INBOX') && (this.currentCategory === 'ALL' || updatedThread.category === this.currentCategory)) ||
                        (this.currentFolder === 'sent' && hasSent && !inTrashOrSpam) ||
                        (this.currentFolder === 'allmail' && !inTrashOrSpam);
                    if (belongs) {
                        this.threads = [updatedThread, ...this.threads].sort((a, b) => b.lastDate - a.lastDate);
                    }
                }

                ['ALL', updatedThread.accountEmail].forEach(sc => {
                    const sentVk = this.getViewCacheKey(sc, 'sent', 'ALL', '');
                    if (this.viewMap.has(sentVk)) {
                        const rest = this.viewMap.get(sentVk).filter(x => x.compositeKey !== ck);
                        if (hasSent && !inTrashOrSpam) rest.unshift(updatedThread);
                        rest.sort((a, b) => b.lastDate - a.lastDate);
                        this.viewMap.set(sentVk, rest);
                        this.folderCache.set(sentVk, rest.map(x => x.compositeKey));
                    }
                    const allVk = this.getViewCacheKey(sc, 'allmail', 'ALL', '');
                    if (this.viewMap.has(allVk)) {
                        const rest = this.viewMap.get(allVk).filter(x => x.compositeKey !== ck);
                        if (!inTrashOrSpam) rest.unshift(updatedThread);
                        rest.sort((a, b) => b.lastDate - a.lastDate);
                        this.viewMap.set(allVk, rest);
                        this.folderCache.set(allVk, rest.map(x => x.compositeKey));
                    }
                });

                this.viewMap.forEach((arr, vk) => {
                    const vIdx = arr.findIndex(x => x.compositeKey === ck);
                    if (vIdx >= 0) {
                        const copy = [...arr];
                        copy[vIdx] = updatedThread;
                        if (vk.endsWith('::')) {
                            copy.sort((a, b) => b.lastDate - a.lastDate);
                        }
                        this.viewMap.set(vk, copy);
                    }
                });
            },

            appendOptimisticReplyToThread(payload) {
                if (!payload?.threadId || !payload?.fromEmail) return null;
                const ck = `${payload.fromEmail}::${payload.threadId}`;
                const t = this.threadCache.get(ck) || this.threads.find(x => x.compositeKey === ck);
                if (!t) return null;

                const prevSnapshot = {
                    lastDate: t.lastDate,
                    timeShort: t.timeShort,
                    snippet: t.snippet,
                    hasAttachment: t.hasAttachment,
                    msgCount: (t.messages || []).length
                };

                const nowMs = Date.now();
                const tempId = `opt_msg_${nowMs}_${Math.random().toString(36).slice(2, 6)}`;
                const bodyOnlyHtml = prepareEmailHtmlForSend(payload.htmlBody || '<p></p>', '');
                const plainText = extractPlainVisibleTextFromHtml(bodyOnlyHtml).replace(/[\u200C\u2060]/g, '').slice(0, 180);
                const cleanHtml = payload.quotedReplyHtml
                    ? prepareEmailHtmlForSend(payload.htmlBody || '<p></p>', payload.quotedReplyHtml)
                    : bodyOnlyHtml;
                const acc = this.accounts.find(a => a.email === payload.fromEmail);

                const optMsg = {
                    id: tempId,
                    isDraft: false,
                    isOptimistic: true,
                    labelIds: ['SENT'],
                    senderName: payload.fromName || acc?.displayName || payload.fromEmail.split('@')[0],
                    senderEmail: payload.fromEmail,
                    to: payload.to || '',
                    cc: payload.cc || '',
                    bcc: payload.bcc || '',
                    replyTo: '',
                    subject: payload.subject || t.subject,
                    messageIdHeader: '',
                    inReplyToHeader: payload.inReplyTo || '',
                    referencesHeader: payload.references || '',
                    internalDate: nowMs,
                    timestamp: 'Sending…',
                    snippet: plainText,
                    plainBodyText: plainText,
                    attNames: (payload.attachments || []).map(a => a.name),
                    hasBinaryDoc: (payload.attachments || []).length > 0,
                    bodyHtml: `<div class="gmail-html-body">${cleanHtml}</div>`,
                    attachments: (payload.attachments || []).map(a => ({
                        messageId: tempId,
                        attachmentId: null,
                        inlineData: a.base64Data || null,
                        name: a.name,
                        mimeType: a.mimeType || 'application/octet-stream',
                        size: a.size || '',
                        previewUrl: '',
                        usedInline: false
                    }))
                };

                t.messages = [...(t.messages || []), optMsg];
                t.lastDate = nowMs;
                t.timeShort = formatInboxDateTime(nowMs);
                if (plainText) t.snippet = plainText;
                if (optMsg.attachments.length) t.hasAttachment = true;
                t.fullLoaded = true;
                t.schemaV = 2;
                this.collapsedMsgIds[ck]?.delete(tempId);
                this.hiddenMsgIds[ck]?.delete(tempId);

                this.replaceThreadEverywhere(t);
                this.renderThreadList();

                if (this.activeKey === ck) {
                    this.renderReader();
                    requestAnimationFrame(() => {
                        const card = document.getElementById(`msgCard_${tempId}`);
                        const rs = document.getElementById('readerScroll');
                        if (card && rs) {
                            const rsRect = rs.getBoundingClientRect();
                            const cRect = card.getBoundingClientRect();
                            rs.scrollTo({
                                top: Math.max(0, rs.scrollTop + (cRect.top - rsRect.top) - 16),
                                behavior: 'smooth'
                            });
                        }
                    });
                }

                return {
                    ck,
                    tempId,
                    optMsg,
                    prevMsgCount: prevSnapshot.msgCount,
                    markSent: (realMsgId) => {
                        optMsg.isOptimistic = false;
                        optMsg.timestamp = new Date().toLocaleString([], {
                            month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
                        });
                        if (realMsgId) {
                            this.collapsedMsgIds[ck]?.delete(realMsgId);
                            this.hiddenMsgIds[ck]?.delete(realMsgId);
                            optMsg.id = realMsgId;
                        }
                        this.replaceThreadEverywhere(t);
                        if (this.activeKey === ck) {
                            const rs = document.getElementById('readerScroll');
                            const keepTop = rs ? rs.scrollTop : 0;
                            this.renderReader();
                            if (rs) rs.scrollTop = keepTop;
                        }
                    },
                    rollback: () => {
                        t.messages = (t.messages || []).filter(m => m.id !== tempId && m !== optMsg);
                        t.lastDate = prevSnapshot.lastDate;
                        t.timeShort = prevSnapshot.timeShort;
                        t.snippet = prevSnapshot.snippet;
                        t.hasAttachment = prevSnapshot.hasAttachment;
                        this.replaceThreadEverywhere(t);
                        this.renderThreadList();
                        if (this.activeKey === ck) this.renderReader();
                    }
                };
            },

            flushPendingSendsOnUnload() {
                if (!this._pendingSendQueue?.size) return;
                this._pendingSendQueue.forEach(({ timerId, payload }) => {
                    clearTimeout(timerId);
                    try {
                        const acc = this.accounts.find(a => a.email === payload.fromEmail);
                        if (!acc?.accessToken) return;
                        const raw = buildMimeRaw(payload);
                        const msgBody = payload.threadId ? { raw, threadId: payload.threadId } : { raw };
                        const jsonStr = JSON.stringify(msgBody);
                        fetch(`${GMAIL_BASE}/messages/send`, {
                            method: 'POST',
                            headers: {
                                Authorization: `Bearer ${acc.accessToken}`,
                                'Content-Type': 'application/json'
                            },
                            body: jsonStr,
                            keepalive: jsonStr.length < 60000
                        }).catch(() => {});
                    } catch (_) {}
                });
                this._pendingSendQueue.clear();
            },

            queueSendWithUndo(payload) {
                let canceled = false;
                const queueId = `snd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
                const optHandle = payload.threadId ? this.appendOptimisticReplyToThread(payload) : null;

                const timerId = setTimeout(async () => {
                    this._pendingSendQueue.delete(queueId);
                    if (canceled) return;
                    await this.dispatchRawEmail(payload, optHandle);
                }, 4200);

                this._pendingSendQueue.set(queueId, { timerId, payload, optHandle });

                this.toast(`Sending to ${payload.to}...`, () => {
                    canceled = true;
                    clearTimeout(timerId);
                    this._pendingSendQueue.delete(queueId);
                    if (optHandle) optHandle.rollback();

                    if (payload._fromInline && this.activeKey === `${payload.fromEmail}::${payload.threadId}`) {
                        this.startThreadReply(payload._inlineReplyMode || 'reply', payload._inlineMsgId || null);
                        const ed = document.getElementById('inlineReplyEditor');
                        if (ed) ed.innerHTML = payload.htmlBody || '<p><br></p>';
                        this.inlineFwdAtts = [...(payload._inlineFwdAtts || [])];
                        this.inlineAtts = [...(payload._inlineAtts || [])];
                        this.renderInlineFwdAtts();
                    } else {
                        this.openCompose({
                            fromEmail: payload.fromEmail,
                            to: payload.to, cc: payload.cc, bcc: payload.bcc,
                            subject: payload.subject, bodyHtml: payload.htmlBody,
                            attachments: payload.attachments, threadId: payload.threadId,
                            draftId: payload.draftId, draftMessageId: payload.draftMessageId,
                            compositeKey: payload.compositeKey, inReplyTo: payload.inReplyTo, references: payload.references,
                            quotedReplyHtml: payload.quotedReplyHtml || ''
                        });
                    }
                    this.toast('Send undone — draft restored');
                });
            },

            async dispatchRawEmail(payload, optHandle = null, opts = {}) {
                try {
                    if (payload.attachments?.some(a => !a.base64Data)) {
                        payload.attachments = await this.hydrateAttachmentsList(payload.attachments, payload.fromEmail);
                    }
                    const raw = buildMimeRaw(payload);
                    const msgBody = payload.threadId ? { raw, threadId: payload.threadId } : { raw };

                    let resolvedDraftId = payload.draftId || null;
                    if (!resolvedDraftId && payload.draftMessageId) {
                        resolvedDraftId = await this.resolveGmailDraftId(payload.fromEmail, payload.draftMessageId, payload.threadId);
                    }

                    let sentRes = null;
                    if (resolvedDraftId) {
                        // Send draft via /drafts/send so Gmail atomically removes it from Drafts & places it in Sent
                        try {
                            const draftResp = await this.gmailReq(payload.fromEmail, '/drafts/send', {
                                method: 'POST',
                                body: JSON.stringify({ id: resolvedDraftId, message: msgBody })
                            });
                            sentRes = draftResp?.message || draftResp;
                        } catch (_) {
                            sentRes = await this.gmailReq(payload.fromEmail, '/messages/send', {
                                method: 'POST', body: JSON.stringify(msgBody)
                            });
                            await this.gmailReq(payload.fromEmail, `/drafts/${encodeURIComponent(resolvedDraftId)}`, { method: 'DELETE' }).catch(() => {});
                        }
                        this.invalidateDraftCaches(payload.fromEmail);
                        if (payload.compositeKey && this.currentFolder === 'drafts') {
                            this.purgeThreadLocally(payload.compositeKey);
                            this.renderAll();
                        }
                    } else {
                        sentRes = await this.gmailReq(payload.fromEmail, '/messages/send', {
                            method: 'POST', body: JSON.stringify(msgBody)
                        });
                    }

                    if (optHandle) {
                        optHandle.markSent(sentRes?.id || null);
                    }

                    this.toast(`Sent from ${payload.fromEmail}`);
                    ['ALL', payload.fromEmail].forEach(sc => {
                        this.completedViews.delete(this.getViewCacheKey(sc, 'sent', 'ALL', ''));
                        this.completedViews.delete(this.getViewCacheKey(sc, 'allmail', 'ALL', ''));
                    });

                    if (payload.threadId) {
                        const ck = `${payload.fromEmail}::${payload.threadId}`;
                        const sentMsgId = sentRes?.id || null;

                        const syncSentThread = async (attempt = 1) => {
                            const refreshed = await this.fetchThreadSummary(payload.fromEmail, payload.threadId, 'full', true).catch(() => null);
                            const hasSentMsg = Boolean(
                                refreshed && (
                                    (sentMsgId && refreshed.messages?.some(m => m.id === sentMsgId)) ||
                                    (!optHandle) ||
                                    ((refreshed.messages?.length || 0) > optHandle.prevMsgCount)
                                )
                            );

                            if (refreshed && !hasSentMsg && optHandle?.optMsg) {
                                // Gmail thread index hasn't attached the new message yet — preserve optimistic reply on refreshed thread and retry shortly
                                refreshed.messages = [...(refreshed.messages || []), optHandle.optMsg];
                                refreshed.lastDate = Math.max(refreshed.lastDate || 0, optHandle.optMsg.internalDate || Date.now());
                                refreshed.timeShort = formatInboxDateTime(refreshed.lastDate);
                                if (optHandle.optMsg.snippet) refreshed.snippet = optHandle.optMsg.snippet;
                                this.replaceThreadEverywhere(refreshed);
                                if (attempt < 3) {
                                    setTimeout(() => syncSentThread(attempt + 1), attempt * 950);
                                }
                                return;
                            }

                            if (refreshed) {
                                refreshed.unread = false;
                                ['ALL', payload.fromEmail].forEach(sc => {
                                    ['ALL', refreshed.category].forEach(cat => {
                                        const vk = this.getViewCacheKey(sc, 'inbox', cat, '');
                                        if (this.viewMap.has(vk)) {
                                            const cur = this.viewMap.get(vk).filter(x => x.compositeKey !== ck);
                                            if ((refreshed.labelIds || []).includes('INBOX') && (cat === 'ALL' || refreshed.category === cat)) {
                                                cur.unshift(refreshed);
                                            }
                                            cur.sort((a, b) => b.lastDate - a.lastDate);
                                            this.viewMap.set(vk, cur);
                                        }
                                    });
                                });

                                this.replaceThreadEverywhere(refreshed);
                                if (!this.searchQuery) {
                                    this.saveQuickSnapshot(this.getViewCacheKey(), this.threads);
                                }
                                this.schedulePersistFastCache();
                                this.renderThreadList();

                                if (this.activeKey === ck) {
                                    const rs = document.getElementById('readerScroll');
                                    const keepTop = rs ? rs.scrollTop : 0;
                                    this.renderReader();
                                    if (rs) rs.scrollTop = keepTop;
                                    this.saveViewState();
                                }
                            } else if (attempt < 3) {
                                setTimeout(() => syncSentThread(attempt + 1), attempt * 950);
                            }
                        };

                        await syncSentThread(1);
                    }
                    if (this.currentFolder === 'sent' && !payload.threadId) await this.loadCurrentMailbox(true);
                    return true;
                } catch (err) {
                    if (optHandle) optHandle.rollback();
                    if (!opts?.silentError) this.toast(`Send failed: ${err.message}`);
                    return false;
                }
            },

            // =====================================================================
            // RELIABLE EXACT-TIME SCHEDULED SEND ENGINE + SCHEDULED MAILBOX VIEW
            // =====================================================================
            async ensureScheduledPayloadsHydrated() {
                if (!this._scheduledPayloadsMap) this._scheduledPayloadsMap = new Map();
                if (this._scheduledPayloadsHydrated) return this._scheduledPayloadsMap;
                try {
                    const stored = await FastDB.get('pm_scheduled_payloads_v1');
                    if (stored && typeof stored === 'object') {
                        Object.entries(stored).forEach(([id, pl]) => {
                            if (id && pl && !this._scheduledPayloadsMap.has(id)) {
                                this._scheduledPayloadsMap.set(id, pl);
                            }
                        });
                    }
                } catch (_) {}
                this._scheduledPayloadsHydrated = true;
                return this._scheduledPayloadsMap;
            },

            async persistScheduledPayloadsMap() {
                if (!this._scheduledPayloadsMap) return;
                const activeIds = new Set((this.meta.scheduled || []).map(s => s?.id).filter(Boolean));
                const obj = {};
                this._scheduledPayloadsMap.forEach((val, key) => {
                    if (activeIds.has(key)) obj[key] = val;
                    else this._scheduledPayloadsMap.delete(key);
                });
                try {
                    await FastDB.set('pm_scheduled_payloads_v1', obj);
                } catch (_) {}
            },

            getActiveScheduledItems(scope = this.accountScope) {
                const delSet = new Set(this.meta.deletedScheduledIds || []);
                const scLow = String(scope || 'ALL').toLowerCase();
                return (this.meta.scheduled || [])
                    .filter(s => {
                        if (!s || !s.id || delSet.has(s.id)) return false;
                        const owner = String(s.accountEmail || s.payload?.fromEmail || '').toLowerCase();
                        if (scope && scope !== 'ALL' && owner && owner !== scLow) return false;
                        return true;
                    })
                    .sort((a, b) => Number(a.sendAt || 0) - Number(b.sendAt || 0));
            },

            resolveScheduledItemFullPayload(item) {
                if (!item) return null;
                const full = this._scheduledPayloadsMap?.get?.(item.id) || null;
                const base = item.payload || {};
                if (!full) return { ...base };
                return {
                    ...base,
                    ...full,
                    attachments: Array.isArray(full.attachments) && full.attachments.length
                        ? full.attachments
                        : (Array.isArray(base.attachments) ? base.attachments : [])
                };
            },

            buildScheduledVirtualThreads(scope = this.accountScope) {
                const items = this.getActiveScheduledItems(scope);
                return items.map(item => {
                    const pl = this.resolveScheduledItemFullPayload(item) || {};
                    const fromEmail = pl.fromEmail || item.accountEmail || this.accounts[0]?.email || '';
                    const acc = this.accounts.find(a => a.email.toLowerCase() === fromEmail.toLowerCase());
                    const fromName = pl.fromName || acc?.displayName || fromEmail.split('@')[0] || 'Me';
                    const ck = `${fromEmail}::sched_${item.id}`;
                    const rawBody = pl.htmlBody || '<p></p>';
                    const plainTxt = (pl.snippet || extractPlainVisibleTextFromHtml(rawBody) || '').replace(/\s+/g, ' ').trim();
                    const atts = Array.isArray(pl.attachments) && pl.attachments.length
                        ? pl.attachments
                        : (Array.isArray(pl.attMeta) ? pl.attMeta : []);
                    const sendAtMs = Number(item.sendAt || Date.now());
                    const timeStr = formatInboxDateTime(sendAtMs);

                    return {
                        id: `sched_${item.id}`,
                        compositeKey: ck,
                        accountEmail: fromEmail,
                        subject: pl.subject || '(No Subject)',
                        snippet: plainTxt || '(No message text)',
                        lastDate: sendAtMs,
                        timeShort: timeStr,
                        unread: false,
                        starred: false,
                        important: false,
                        isDraft: false,
                        inTrash: false,
                        inSpam: false,
                        hasAttachment: atts.length > 0,
                        labelIds: ['SCHEDULED'],
                        category: 'PRIMARY',
                        fullLoaded: true,
                        schemaV: 2,
                        _isScheduled: true,
                        _scheduledId: item.id,
                        _scheduledSendAt: sendAtMs,
                        _cloudQueued: Boolean(item.cloudQueued),
                        messages: [{
                            id: `sched_msg_${item.id}`,
                            threadId: `sched_${item.id}`,
                            senderName: fromName,
                            senderEmail: fromEmail,
                            to: pl.to || '',
                            cc: pl.cc || '',
                            bcc: pl.bcc || '',
                            subject: pl.subject || '(No Subject)',
                            snippet: plainTxt,
                            plainBodyText: plainTxt,
                            bodyHtml: `<div class="gmail-html-body">${rawBody}</div>`,
                            internalDate: sendAtMs,
                            timestamp: `Scheduled for ${timeStr}`,
                            attachments: atts,
                            labelIds: ['SCHEDULED'],
                            isDraft: false
                        }]
                    };
                });
            },

            armScheduledSendTimer() {
                if (this._schedExactTimer) {
                    clearTimeout(this._schedExactTimer);
                    this._schedExactTimer = null;
                }
                const delSet = new Set(this.meta.deletedScheduledIds || []);
                const pending = (this.meta.scheduled || []).filter(s => s && s.id && !delSet.has(s.id));
                if (!pending.length) return;

                const now = Date.now();
                let nextAt = Infinity;
                for (const s of pending) {
                    const effAt = Math.max(Number(s.sendAt || 0), Number(s._retryAfter || 0));
                    if (effAt < nextAt) nextAt = effAt;
                }
                if (!isFinite(nextAt)) return;

                const delayMs = nextAt <= now ? 120 : Math.min(nextAt - now + 100, 30000);
                this._schedExactTimer = setTimeout(() => {
                    this._schedExactTimer = null;
                    this.dispatchDueScheduled();
                }, delayMs);
            },

            formatLocalIsoDate(d) {
                const yr = d.getFullYear();
                const mo = String(d.getMonth() + 1).padStart(2, '0');
                const da = String(d.getDate()).padStart(2, '0');
                return `${yr}-${mo}-${da}`;
            },

            formatLocalIsoTime(d) {
                const hh = String(d.getHours()).padStart(2, '0');
                const mm = String(d.getMinutes()).padStart(2, '0');
                return `${hh}:${mm}`;
            },

            populateSchedulePresetDropdown() {
                const sel = document.getElementById('schedPresetSelect');
                if (!sel) return;
                const now = new Date();
                const fmtShort = (dt) => dt.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
                const fmtTimeOnly = (dt) => dt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

                const opts = [{ val: '', label: '' }];
                opts.push({ val: 'm15', label: `In 15 minutes (${fmtTimeOnly(new Date(now.getTime() + 15 * 60000))})` });
                opts.push({ val: 'm30', label: `In 30 minutes (${fmtTimeOnly(new Date(now.getTime() + 30 * 60000))})` });
                opts.push({ val: 'h1', label: `In 1 hour (${fmtTimeOnly(new Date(now.getTime() + 3600000))})` });
                opts.push({ val: 'h2', label: `In 2 hours (${fmtTimeOnly(new Date(now.getTime() + 2 * 3600000))})` });
                opts.push({ val: 'h4', label: `In 4 hours (${fmtTimeOnly(new Date(now.getTime() + 4 * 3600000))})` });

                const today17 = new Date(now); today17.setHours(17, 0, 0, 0);
                if (today17.getTime() > now.getTime() + 10 * 60000) {
                    opts.push({ val: 'today17', label: `Later today (${fmtTimeOnly(today17)})` });
                }
                const tonight20 = new Date(now); tonight20.setHours(20, 0, 0, 0);
                if (tonight20.getTime() > now.getTime() + 10 * 60000) {
                    opts.push({ val: 'tonight20', label: `Tonight (${fmtTimeOnly(tonight20)})` });
                }

                const tmrw9 = new Date(now); tmrw9.setDate(tmrw9.getDate() + 1); tmrw9.setHours(9, 0, 0, 0);
                opts.push({ val: 'tmrw9', label: `Tomorrow morning (${fmtShort(tmrw9)})` });

                const tmrw14 = new Date(now); tmrw14.setDate(tmrw14.getDate() + 1); tmrw14.setHours(14, 0, 0, 0);
                opts.push({ val: 'tmrw14', label: `Tomorrow afternoon (${fmtShort(tmrw14)})` });

                const tmrw18 = new Date(now); tmrw18.setDate(tmrw18.getDate() + 1); tmrw18.setHours(18, 0, 0, 0);
                opts.push({ val: 'tmrw18', label: `Tomorrow evening (${fmtShort(tmrw18)})` });

                const nextMon = new Date(now);
                const daysUntilMon = ((8 - nextMon.getDay()) % 7) || 7;
                nextMon.setDate(nextMon.getDate() + daysUntilMon);
                nextMon.setHours(9, 0, 0, 0);
                opts.push({ val: 'nextmon9', label: `Next Monday morning (${fmtShort(nextMon)})` });

                const days3 = new Date(now); days3.setDate(days3.getDate() + 3); days3.setHours(9, 0, 0, 0);
                opts.push({ val: 'days3_9', label: `In 3 days (${fmtShort(days3)})` });

                const week1 = new Date(now); week1.setDate(week1.getDate() + 7); week1.setHours(9, 0, 0, 0);
                opts.push({ val: 'week1_9', label: `Next week (${fmtShort(week1)})` });

                sel.innerHTML = opts.map(o => `<option value="${o.val}">${esc(o.label)}</option>`).join('');
                sel.value = '';
            },

            resolvePresetDateObj(presetCode) {
                const now = new Date();
                if (!presetCode) return null;
                if (presetCode === 'm15') return new Date(now.getTime() + 15 * 60000);
                if (presetCode === 'm30') return new Date(now.getTime() + 30 * 60000);
                if (presetCode === 'h1') return new Date(now.getTime() + 3600000);
                if (presetCode === 'h2') return new Date(now.getTime() + 2 * 3600000);
                if (presetCode === 'h4') return new Date(now.getTime() + 4 * 3600000);
                if (presetCode === 'today17') { const d = new Date(now); d.setHours(17, 0, 0, 0); return d; }
                if (presetCode === 'tonight20') { const d = new Date(now); d.setHours(20, 0, 0, 0); return d; }
                if (presetCode === 'tmrw9') { const d = new Date(now); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d; }
                if (presetCode === 'tmrw14') { const d = new Date(now); d.setDate(d.getDate() + 1); d.setHours(14, 0, 0, 0); return d; }
                if (presetCode === 'tmrw18') { const d = new Date(now); d.setDate(d.getDate() + 1); d.setHours(18, 0, 0, 0); return d; }
                if (presetCode === 'nextmon9') {
                    const d = new Date(now);
                    const add = ((8 - d.getDay()) % 7) || 7;
                    d.setDate(d.getDate() + add);
                    d.setHours(9, 0, 0, 0);
                    return d;
                }
                if (presetCode === 'days3_9') { const d = new Date(now); d.setDate(d.getDate() + 3); d.setHours(9, 0, 0, 0); return d; }
                if (presetCode === 'week1_9') { const d = new Date(now); d.setDate(d.getDate() + 7); d.setHours(9, 0, 0, 0); return d; }
                return null;
            },

            parseManualScheduleInputsMs() {
                const dVal = (document.getElementById('schedDateIn')?.value || '').trim();
                const tVal = (document.getElementById('schedTimeIn')?.value || '').trim();
                if (!dVal || !tVal) return null;
                const dm = dVal.match(/^(\d{4})-(\d{2})-(\d{2})$/);
                const tm = tVal.match(/^(\d{1,2}):(\d{2})/);
                if (!dm || !tm) return null;
                const dt = new Date(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), Number(tm[1]), Number(tm[2]), 0, 0);
                const ms = dt.getTime();
                return isNaN(ms) ? null : ms;
            },

            updateSchedulePreviewHint() {
                const hint = document.getElementById('schedPreviewHint');
                if (!hint) return;
                const dVal = (document.getElementById('schedDateIn')?.value || '').trim();
                const tVal = (document.getElementById('schedTimeIn')?.value || '').trim();
                if (!dVal && !tVal) {
                    hint.className = 'px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-[11px] text-slate-500 dark:text-slate-400 leading-snug';
                    hint.textContent = 'Select a date & time above or choose a quick option from the dropdown.';
                    return;
                }
                if (dVal && !tVal) {
                    hint.className = 'px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-[11px] text-amber-700 dark:text-amber-300 font-medium leading-snug';
                    hint.textContent = 'Please also pick a send time above.';
                    return;
                }
                const ms = this.parseManualScheduleInputsMs();
                if (!ms) {
                    hint.textContent = 'Select a valid date and time.';
                    return;
                }
                if (ms <= Date.now() + 5000) {
                    hint.className = 'px-3 py-2 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-[11px] text-rose-600 dark:text-rose-300 font-semibold leading-snug';
                    hint.textContent = 'Selected time is in the past — pick a future date & time.';
                    return;
                }
                const niceStr = new Date(ms).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
                hint.className = 'px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-[11px] text-emerald-700 dark:text-emerald-300 font-semibold leading-snug';
                hint.textContent = `Will send automatically on ${niceStr}`;
            },

            clearScheduleModalInputs() {
                const dIn = document.getElementById('schedDateIn');
                const tIn = document.getElementById('schedTimeIn');
                const pSel = document.getElementById('schedPresetSelect');
                if (dIn) dIn.value = '';
                if (tIn) tIn.value = '';
                if (pSel) pSel.value = '';
                this.updateSchedulePreviewHint();
            },

            applySchedulePresetDropdown(presetVal) {
                const dt = this.resolvePresetDateObj(presetVal);
                if (!dt) {
                    this.updateSchedulePreviewHint();
                    return;
                }
                const dIn = document.getElementById('schedDateIn');
                const tIn = document.getElementById('schedTimeIn');
                if (dIn) dIn.value = this.formatLocalIsoDate(dt);
                if (tIn) tIn.value = this.formatLocalIsoTime(dt);
                this.updateSchedulePreviewHint();
            },

            onScheduleManualInput(changedField = '') {
                const pSel = document.getElementById('schedPresetSelect');
                if (pSel) pSel.value = '';
                const dIn = document.getElementById('schedDateIn');
                const tIn = document.getElementById('schedTimeIn');
                // If user picked a time first while date was blank, auto-fill today (or tomorrow if that time already passed today)
                if (changedField === 'time' && tIn?.value && dIn && !dIn.value) {
                    const now = new Date();
                    const tm = tIn.value.match(/^(\d{1,2}):(\d{2})/);
                    const candidate = new Date(now);
                    if (tm) {
                        candidate.setHours(Number(tm[1]), Number(tm[2]), 0, 0);
                        if (candidate.getTime() <= now.getTime() + 15000) {
                            candidate.setDate(candidate.getDate() + 1);
                        }
                    }
                    dIn.value = this.formatLocalIsoDate(candidate);
                }
                this.updateSchedulePreviewHint();
            },

            // =====================================================================
            // 24/7 FREE CLOUDFLARE WORKER OFFLINE SCHEDULER CLIENT
            // =====================================================================
            normalizeWorkerUrl(rawUrl = '') {
                let u = String(rawUrl || '').trim();
                if (!u) return '';
                if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
                return u.replace(/\/+$/, '');
            },

            hasCloudWorkerConfigured() {
                const url = this.normalizeWorkerUrl(this.workerUrl);
                const sec = String(this.workerSecret || '').trim();
                return Boolean(url && sec);
            },

            isAccountLinkedOnCloudWorker(email) {
                if (!email || !this.hasCloudWorkerConfigured()) return false;
                const emLow = String(email).trim().toLowerCase();
                return (this.workerLinkedAccounts || []).some(e => String(e || '').toLowerCase() === emLow);
            },

            async cloudWorkerFetch(path, { method = 'GET', bodyObj = null, useLiveModalInputs = false } = {}) {
                const rawUrl = useLiveModalInputs
                    ? (document.getElementById('workerUrlIn')?.value || this.workerUrl)
                    : this.workerUrl;
                const rawSec = useLiveModalInputs
                    ? (document.getElementById('workerSecretIn')?.value || this.workerSecret)
                    : this.workerSecret;
                const baseUrl = this.normalizeWorkerUrl(rawUrl);
                const secret = String(rawSec || '').trim();
                if (!baseUrl) throw new Error('Enter your Cloudflare Worker URL first');

                const headers = {};
                if (secret) headers['Authorization'] = `Bearer ${secret}`;
                if (bodyObj !== null) headers['Content-Type'] = 'application/json';

                const resp = await fetch(`${baseUrl}${path}`, {
                    method,
                    headers,
                    ...(bodyObj !== null ? { body: JSON.stringify(bodyObj) } : {})
                });
                const data = await resp.json().catch(() => ({}));
                return { status: resp.status, ok: resp.ok && data?.ok !== false, data };
            },

            generateWorkerSecretKey() {
                const bytes = new Uint8Array(20);
                if (window.crypto?.getRandomValues) window.crypto.getRandomValues(bytes);
                else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
                const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
                const key = `pm_wk_${hex}`;
                const inp = document.getElementById('workerSecretIn');
                if (inp) {
                    inp.type = 'text';
                    inp.value = key;
                }
                navigator.clipboard?.writeText?.(key).catch(() => {});
                this.toast('Generated Worker Secret Key & copied to clipboard — paste as WORKER_SECRET in Cloudflare & click Save Config');
            },

            updateWorkerCallbackPreview() {
                const el = document.getElementById('workerRedirectUriPreview');
                if (!el) return;
                const raw = document.getElementById('workerUrlIn')?.value || this.workerUrl || '';
                const clean = this.normalizeWorkerUrl(raw);
                el.textContent = clean ? `${clean}/oauth/callback` : 'https://<your-worker>.workers.dev/oauth/callback';
            },

            async copyCloudflareWorkerScript() {
                try {
                    const r = await fetch('./cloudflare-worker/worker.js', { cache: 'no-store' });
                    if (!r.ok) throw new Error('Could not fetch ./cloudflare-worker/worker.js');
                    const code = await r.text();
                    await navigator.clipboard.writeText(code);
                    this.toast('Copied complete worker.js to clipboard — paste into Cloudflare Worker editor & click Deploy!');
                } catch (_) {
                    this.toast('Open cloudflare-worker/worker.js from the zip package and paste it into your Cloudflare Worker');
                }
            },

            setWorkerStatusBadgeUI(state, label) {
                const badge = document.getElementById('workerConnStatusBadge');
                if (!badge) return;
                if (state === 'ok') {
                    badge.className = 'px-2.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-semibold';
                } else if (state === 'warn') {
                    badge.className = 'px-2.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 text-[10px] font-semibold';
                } else if (state === 'err') {
                    badge.className = 'px-2.5 py-0.5 rounded-full bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300 text-[10px] font-semibold';
                } else {
                    badge.className = 'px-2.5 py-0.5 rounded-full bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-semibold';
                }
                badge.textContent = label;
            },

            async testCloudWorkerConnection(silent = false) {
                const rawUrl = (document.getElementById('workerUrlIn')?.value ?? this.workerUrl ?? '').trim();
                const rawSec = (document.getElementById('workerSecretIn')?.value ?? this.workerSecret ?? '').trim();
                if (!rawUrl) {
                    this.setWorkerStatusBadgeUI('idle', 'Not Configured');
                    if (!silent) this.toast('Enter your Cloudflare Worker URL first');
                    return false;
                }
                this.setWorkerStatusBadgeUI('warn', 'Checking…');
                try {
                    const health = await this.cloudWorkerFetch('/health', { useLiveModalInputs: true });
                    if (!health.ok) throw new Error(health.data?.error || `HTTP ${health.status}`);
                    const hd = health.data || {};
                    if (!hd.kvBound) {
                        this.setWorkerStatusBadgeUI('warn', 'Missing SCHED_KV Binding');
                        if (!silent) this.toast('Worker reachable, but SCHED_KV binding is missing in Cloudflare Settings');
                        return false;
                    }
                    if (!hd.oauthConfigured) {
                        this.setWorkerStatusBadgeUI('warn', 'Missing Google Client Secret');
                        if (!silent) this.toast('Worker reachable — add GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET in Cloudflare Settings');
                        return false;
                    }
                    if (!rawSec) {
                        this.setWorkerStatusBadgeUI('warn', 'Enter Worker Secret');
                        if (!silent) this.toast('Enter or generate your Worker Secret Key');
                        return false;
                    }
                    const st = await this.cloudWorkerFetch('/jobs/status', { useLiveModalInputs: true });
                    if (!st.ok) {
                        this.setWorkerStatusBadgeUI('err', st.status === 401 ? 'Secret Key Mismatch' : 'Auth Error');
                        if (!silent) this.toast(st.data?.error || 'Worker Secret Key did not match WORKER_SECRET on Cloudflare');
                        return false;
                    }

                    // Persist verified live inputs immediately so Authorize buttons work without closing the modal first
                    this.workerUrl = this.normalizeWorkerUrl(rawUrl);
                    this.workerSecret = rawSec;
                    safeSetLocalStorage('pm_cf_worker_url_v1', this.workerUrl);
                    safeSetLocalStorage('pm_cf_worker_sec_v1', this.workerSecret);
                    this.workerLinkedAccounts = Array.isArray(st.data.linkedAccounts) ? st.data.linkedAccounts : [];
                    safeSetLocalStorage('pm_cf_worker_accs_v1', JSON.stringify(this.workerLinkedAccounts));

                    this.setWorkerStatusBadgeUI('ok', `✓ Cloud Active (${(st.data.queuedJobs || []).length} queued)`);
                    this.renderWorkerAccountsAuthList();
                    if (!silent) this.toast('Connected to Cloudflare Worker — 24/7 Cloud Scheduler ready!');
                    return true;
                } catch (err) {
                    this.setWorkerStatusBadgeUI('err', 'Unreachable');
                    if (!silent) this.toast(`Worker connection failed: ${err.message}`);
                    return false;
                }
            },

            renderWorkerAccountsAuthList() {
                const listEl = document.getElementById('workerAccountsAuthList');
                if (!listEl) return;
                if (!this.accounts.length) {
                    listEl.innerHTML = `<div class="text-[11px] text-slate-400 py-1.5">Sign in to a Gmail account first to authorize 24/7 offline sending.</div>`;
                    return;
                }
                const configured = Boolean(
                    this.normalizeWorkerUrl(document.getElementById('workerUrlIn')?.value ?? this.workerUrl) &&
                    String(document.getElementById('workerSecretIn')?.value ?? this.workerSecret ?? '').trim()
                );
                listEl.innerHTML = this.accounts.map(acc => {
                    const linked = this.isAccountLinkedOnCloudWorker(acc.email);
                    return `
                        <div class="px-2.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2">
                            <div class="flex items-center gap-2 min-w-0">
                                <i class="ph-fill ${linked ? 'ph-check-circle text-emerald-500' : 'ph-clock text-slate-400'} text-sm shrink-0"></i>
                                <span class="font-semibold text-slate-800 dark:text-slate-100 truncate">${esc(acc.email)}</span>
                                ${linked
                                    ? `<span class="px-1.5 py-0.2 rounded bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[9.5px] font-bold shrink-0">24/7 Offline Active</span>`
                                    : `<span class="px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 text-[9.5px] shrink-0">Browser-only</span>`}
                            </div>
                            <div class="flex items-center gap-1.5 shrink-0">
                                <button type="button" onclick="app.authorizeAccountOnCloudWorker('${esc(acc.email)}')" class="px-2.5 py-1 rounded-lg ${linked ? 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200' : 'bg-emerald-600 hover:bg-emerald-700 text-white'} font-semibold text-[10.5px] transition-colors" ${!configured ? 'title="Enter Worker URL &amp; Secret Key above first"' : ''}>
                                    ${linked ? 'Re-authorize' : 'Authorize 24/7 Offline'}
                                </button>
                                ${linked ? `<button type="button" onclick="app.unlinkAccountFromCloudWorker('${esc(acc.email)}')" class="px-2 py-1 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/15 font-medium text-[10.5px]" title="Unlink offline token">Unlink</button>` : ''}
                            </div>
                        </div>
                    `;
                }).join('');
            },

            async authorizeAccountOnCloudWorker(email) {
                const rawUrl = (document.getElementById('workerUrlIn')?.value ?? this.workerUrl ?? '').trim();
                const rawSec = (document.getElementById('workerSecretIn')?.value ?? this.workerSecret ?? '').trim();
                if (!rawUrl || !rawSec) {
                    this.toast('Enter your Cloudflare Worker URL and Secret Key above first');
                    return;
                }
                this.workerUrl = this.normalizeWorkerUrl(rawUrl);
                this.workerSecret = rawSec;
                safeSetLocalStorage('pm_cf_worker_url_v1', this.workerUrl);
                safeSetLocalStorage('pm_cf_worker_sec_v1', this.workerSecret);

                const pop = window.open('about:blank', 'PureMailWorkerOAuth', 'width=520,height=650,menubar=no,toolbar=no,resizable=yes,scrollbars=yes');
                if (!pop) {
                    this.toast('Allow popups for PureMail to complete Google offline authorization');
                    return;
                }
                try {
                    pop.document.write('<!DOCTYPE html><html><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#090b10;color:#e2e8f0;font-family:system-ui,sans-serif;font-size:13px;">Connecting to Cloudflare Worker…</body></html>');
                    pop.document.close();
                } catch (_) {}

                try {
                    const res = await this.cloudWorkerFetch('/oauth/url', {
                        method: 'POST',
                        useLiveModalInputs: true,
                        bodyObj: { email, origin: window.location.origin }
                    });
                    if (!res.ok || !res.data?.authUrl) {
                        try { pop.close(); } catch (_) {}
                        this.toast(res.data?.error || 'Could not generate OAuth URL — verify Worker URL & Secret Key');
                        return;
                    }
                    pop.location.href = res.data.authUrl;

                    // Fallback poll in case browser COOP policy clears window.opener on Google redirect
                    const pollId = setInterval(() => {
                        if (pop.closed) {
                            clearInterval(pollId);
                            this.syncScheduledWithCloudWorker(true).then(() => {
                                this.renderWorkerAccountsAuthList();
                                this.testCloudWorkerConnection(true);
                            });
                        }
                    }, 900);
                } catch (err) {
                    try { pop.close(); } catch (_) {}
                    this.toast(`Authorization failed: ${err.message}`);
                }
            },

            async unlinkAccountFromCloudWorker(email) {
                if (!this.hasCloudWorkerConfigured()) return;
                try {
                    await this.cloudWorkerFetch(`/oauth/token?email=${encodeURIComponent(email)}`, { method: 'DELETE' });
                    this.workerLinkedAccounts = (this.workerLinkedAccounts || []).filter(e => String(e || '').toLowerCase() !== email.toLowerCase());
                    safeSetLocalStorage('pm_cf_worker_accs_v1', JSON.stringify(this.workerLinkedAccounts));
                    this.renderWorkerAccountsAuthList();
                    this.toast(`Unlinked 24/7 offline send for ${email}`);
                } catch (err) {
                    this.toast(`Unlink failed: ${err.message}`);
                }
            },

            updateScheduleModalCloudStatusBar(senderEmail = '') {
                const bar = document.getElementById('schedCloudStatusBar');
                if (!bar) return;
                const effEmail = senderEmail || (this.scheduleTarget === 'compose'
                    ? (document.getElementById('compFrom')?.value || this.accounts[0]?.email || '')
                    : (this.getActiveThreadAccountEmail?.() || this.accounts[0]?.email || ''));
                if (this.hasCloudWorkerConfigured() && this.isAccountLinkedOnCloudWorker(effEmail)) {
                    bar.className = 'px-3 py-1.5 rounded-xl bg-emerald-50/80 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-[10.5px] text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2';
                    bar.innerHTML = `<span class="inline-flex items-center gap-1.5 font-semibold"><i class="ph-fill ph-cloud-check text-emerald-500 text-xs"></i><span>24/7 Cloud Offline Send active (sends even if PC is off)</span></span>`;
                } else if (this.hasCloudWorkerConfigured()) {
                    bar.className = 'px-3 py-1.5 rounded-xl bg-amber-50/80 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-[10.5px] text-amber-800 dark:text-amber-300 flex items-center justify-between gap-2';
                    bar.innerHTML = `<span class="truncate">Authorize <strong>${esc(effEmail)}</strong> for offline send</span><button type="button" onclick="app.closeModal('scheduleModal');app.openModal('setupModal')" class="font-bold underline shrink-0">Authorize</button>`;
                } else {
                    bar.className = 'px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/70 text-[10.5px] text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2';
                    bar.innerHTML = `<span>Browser-tab mode (keep tab open, or connect Free Cloud Worker)</span><button type="button" onclick="app.closeModal('scheduleModal');app.openModal('setupModal')" class="text-brand-600 dark:text-emerald-400 font-semibold hover:underline shrink-0">Setup 24/7</button>`;
                }
            },

            async pushLocalScheduledItemToCloudWorker(item) {
                if (!item || !item.id || !this.hasCloudWorkerConfigured()) return false;
                await this.ensureScheduledPayloadsHydrated();
                const fullPayload = this.resolveScheduledItemFullPayload(item);
                const fromEmail = fullPayload?.fromEmail || item.accountEmail || '';
                if (!fromEmail || !fullPayload?.to || !this.isAccountLinkedOnCloudWorker(fromEmail)) return false;

                if (fullPayload.attachments?.some(a => !a.base64Data)) {
                    fullPayload.attachments = await this.hydrateAttachmentsList(fullPayload.attachments, fromEmail);
                }
                const rawMime = buildMimeRaw(fullPayload);
                const res = await this.cloudWorkerFetch('/jobs', {
                    method: 'POST',
                    bodyObj: {
                        id: item.id,
                        sendAt: Number(item.sendAt),
                        createdAt: Number(item.createdAt || Date.now()),
                        accountEmail: fromEmail,
                        threadId: fullPayload.threadId || null,
                        draftId: fullPayload.draftId || null,
                        draftMessageId: fullPayload.draftMessageId || null,
                        raw: rawMime,
                        meta: item.payload || {}
                    }
                });
                if (res.ok) {
                    item.cloudQueued = true;
                    return true;
                }
                return false;
            },

            async syncScheduledWithCloudWorker(pushLocalQueued = false) {
                if (!this.hasCloudWorkerConfigured() || this._syncingCloudWorker) return false;
                this._syncingCloudWorker = true;
                try {
                    await this.ensureScheduledPayloadsHydrated();
                    const res = await this.cloudWorkerFetch('/jobs/status');
                    if (!res.ok) return false;

                    const linked = Array.isArray(res.data?.linkedAccounts) ? res.data.linkedAccounts : [];
                    this.workerLinkedAccounts = linked;
                    safeSetLocalStorage('pm_cf_worker_accs_v1', JSON.stringify(linked));

                    const recentlySent = Array.isArray(res.data?.recentlySent) ? res.data.recentlySent : [];
                    const sentIdMap = new Map(recentlySent.filter(r => r?.id).map(r => [r.id, r]));
                    let anyChanged = false;
                    const affectedSentAccounts = new Set();

                    // 1. Reconcile items that the Cloudflare Worker already sent while PureMail was closed / PC was off!
                    const delSet = new Set(this.meta.deletedScheduledIds || []);
                    const remaining = [];
                    for (const item of (this.meta.scheduled || [])) {
                        if (!item || !item.id) continue;
                        if (sentIdMap.has(item.id)) {
                            delSet.add(item.id);
                            if (this._scheduledPayloadsMap) this._scheduledPayloadsMap.delete(item.id);
                            const receipt = sentIdMap.get(item.id);
                            if (receipt?.accountEmail) affectedSentAccounts.add(receipt.accountEmail);
                            else if (item.accountEmail) affectedSentAccounts.add(item.accountEmail);
                            anyChanged = true;
                        } else if (!delSet.has(item.id)) {
                            remaining.push(item);
                        }
                    }

                    // 2. Import any cloud-queued scheduled items created on another device
                    const remoteJobs = Array.isArray(res.data?.queuedJobs) ? res.data.queuedJobs : [];
                    const remoteIds = new Set(remoteJobs.map(j => j?.id).filter(Boolean));
                    const localById = new Map(remaining.map(s => [s.id, s]));

                    for (const rj of remoteJobs) {
                        if (!rj?.id || delSet.has(rj.id)) continue;
                        if (localById.has(rj.id)) {
                            const loc = localById.get(rj.id);
                            if (!loc.cloudQueued || Number(loc.sendAt) !== Number(rj.sendAt)) {
                                loc.cloudQueued = true;
                                loc.sendAt = Number(rj.sendAt);
                                anyChanged = true;
                            }
                        } else {
                            remaining.push({
                                id: rj.id,
                                sendAt: Number(rj.sendAt),
                                createdAt: Number(rj.createdAt || Date.now()),
                                accountEmail: rj.accountEmail,
                                cloudQueued: true,
                                payload: rj.meta || {}
                            });
                            anyChanged = true;
                        }
                    }

                    this.meta.scheduled = remaining;
                    this.meta.deletedScheduledIds = [...delSet].slice(-400);

                    // 3. Optionally upgrade any local-only scheduled messages to 24/7 Cloud Offline Send!
                    if (pushLocalQueued) {
                        for (const item of this.meta.scheduled) {
                            if (!item.cloudQueued && !remoteIds.has(item.id)) {
                                const pushed = await this.pushLocalScheduledItemToCloudWorker(item).catch(() => false);
                                if (pushed) anyChanged = true;
                            }
                        }
                    }

                    if (anyChanged) {
                        await this.persistScheduledPayloadsMap();
                        this.saveMeta(true);
                        this.armScheduledSendTimer();
                        affectedSentAccounts.forEach(em => {
                            ['ALL', em].forEach(sc => {
                                this.completedViews.delete(this.getViewCacheKey(sc, 'sent', 'ALL', ''));
                                this.completedViews.delete(this.getViewCacheKey(sc, 'allmail', 'ALL', ''));
                                this.completedViews.delete(this.getViewCacheKey(sc, 'inbox', 'ALL', ''));
                            });
                        });
                        this.renderSidebar();
                        if (this.currentFolder === 'scheduled') {
                            this.threads = this.buildScheduledVirtualThreads();
                            this.renderThreadList();
                            if (this.activeKey && !this.threads.some(x => x.compositeKey === this.activeKey)) {
                                this.activeKey = null;
                                this.updateSplitPaneLayout();
                            }
                        } else if (affectedSentAccounts.size > 0 && (this.currentFolder === 'sent' || this.currentFolder === 'inbox')) {
                            this.loadCurrentMailbox(true).catch(() => {});
                        }
                    }
                    return true;
                } catch (_) {
                    return false;
                } finally {
                    this._syncingCloudWorker = false;
                }
            },

            openScheduleModal(target) {
                if (target === 'compose') {
                    const toVal = this.getRecipientFieldValue('compTo');
                    if (!toVal) { this.toast('Add at least one recipient in To before scheduling'); return; }
                } else if (target === 'inline' && this.replyMode === 'forward') {
                    const fTo = this.getRecipientFieldValue('inlineFwdTo');
                    const fCc = this.getRecipientFieldValue('inlineFwdCc');
                    const fBcc = this.getRecipientFieldValue('inlineFwdBcc');
                    if (!fTo && !fCc && !fBcc) { this.toast('Enter a recipient in To, Cc, or Bcc before scheduling'); return; }
                }
                this.scheduleTarget = target;
                this._rescheduleItemId = null;
                const titleEl = document.getElementById('schedModalTitleText');
                const btnLbl = document.getElementById('schedSubmitBtnLabel');
                if (titleEl) titleEl.textContent = 'Schedule Send';
                if (btnLbl) btnLbl.textContent = 'Schedule Message';

                const dIn = document.getElementById('schedDateIn');
                if (dIn) dIn.min = this.formatLocalIsoDate(new Date());
                this.populateSchedulePresetDropdown();
                this.clearScheduleModalInputs();
                this.updateScheduleModalCloudStatusBar();
                this.openModal('scheduleModal');
            },

            openRescheduleModal(schedId) {
                const item = (this.meta.scheduled || []).find(s => s && s.id === schedId);
                if (!item) return;
                this.scheduleTarget = 'reschedule';
                this._rescheduleItemId = schedId;
                const titleEl = document.getElementById('schedModalTitleText');
                const btnLbl = document.getElementById('schedSubmitBtnLabel');
                if (titleEl) titleEl.textContent = 'Reschedule Send Time';
                if (btnLbl) btnLbl.textContent = 'Update Schedule';

                const dIn = document.getElementById('schedDateIn');
                const tIn = document.getElementById('schedTimeIn');
                if (dIn) dIn.min = this.formatLocalIsoDate(new Date());
                this.populateSchedulePresetDropdown();
                const curDt = new Date(Number(item.sendAt || Date.now() + 3600000));
                if (dIn) dIn.value = this.formatLocalIsoDate(curDt);
                if (tIn) tIn.value = this.formatLocalIsoTime(curDt);
                this.updateSchedulePreviewHint();
                this.updateScheduleModalCloudStatusBar(item.accountEmail || item.payload?.fromEmail || '');
                this.openModal('scheduleModal');
            },

            async commitSchedule(sendAtMs) {
                if (!sendAtMs || isNaN(sendAtMs) || sendAtMs <= Date.now() + 5000) {
                    this.toast('Please select a future date and time');
                    return;
                }
                await this.ensureScheduledPayloadsHydrated();

                if (this.scheduleTarget === 'reschedule' && this._rescheduleItemId) {
                    const item = (this.meta.scheduled || []).find(s => s && s.id === this._rescheduleItemId);
                    if (!item) { this.closeModal('scheduleModal'); return; }
                    if (item.cloudQueued && this.hasCloudWorkerConfigured()) {
                        const patchRes = await this.cloudWorkerFetch(`/jobs/${encodeURIComponent(item.id)}`, {
                            method: 'PATCH',
                            bodyObj: { sendAt: sendAtMs }
                        }).catch(() => ({ ok: false }));
                        if (patchRes?.data?.alreadySent) {
                            this.removeScheduledRecordPermanently(item.id);
                            this.closeModal('scheduleModal');
                            this.toast('Message was already dispatched by 24/7 Cloud Worker');
                            return;
                        }
                    }
                    item.sendAt = sendAtMs;
                    delete item._retryAfter;
                    this._rescheduleItemId = null;
                    this.saveMeta(true);
                    this.armScheduledSendTimer();
                    this.closeModal('scheduleModal');
                    this.renderSidebar();
                    if (this.currentFolder === 'scheduled') {
                        this.threads = this.buildScheduledVirtualThreads();
                        this.renderThreadList();
                        if (this.activeKey) this.renderReader();
                    }
                    this.toast(`Rescheduled for ${formatInboxDateTime(sendAtMs)}${item.cloudQueued ? ' (24/7 Cloud synced)' : ''}`);
                    return;
                }

                const payload = this.scheduleTarget === 'compose' ? this.buildComposePayload() : await this.buildInlinePayload();
                if (!payload) return;
                if (payload.attachments?.some(a => !a.base64Data)) {
                    payload.attachments = await this.hydrateAttachmentsList(payload.attachments, payload.fromEmail);
                }

                const schedId = `sch_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
                this._scheduledPayloadsMap.set(schedId, { ...payload });

                const plainPreview = (extractPlainVisibleTextFromHtml(payload.htmlBody || '') || '').replace(/\s+/g, ' ').trim().slice(0, 180);
                const slimPayload = {
                    fromEmail: payload.fromEmail,
                    fromName: payload.fromName,
                    to: payload.to || '',
                    cc: payload.cc || '',
                    bcc: payload.bcc || '',
                    subject: payload.subject || '(No Subject)',
                    htmlBody: (payload.htmlBody && payload.htmlBody.length <= 45000) ? payload.htmlBody : '',
                    quotedReplyHtml: (payload.quotedReplyHtml && payload.quotedReplyHtml.length <= 20000) ? payload.quotedReplyHtml : '',
                    snippet: plainPreview,
                    threadId: payload.threadId || null,
                    draftId: payload.draftId || null,
                    draftMessageId: payload.draftMessageId || null,
                    compositeKey: payload.compositeKey || null,
                    inReplyTo: payload.inReplyTo || '',
                    references: payload.references || '',
                    attMeta: (payload.attachments || []).map(a => ({ name: a.name, size: a.size, mimeType: a.mimeType }))
                };

                let cloudQueued = false;
                if (this.hasCloudWorkerConfigured()) {
                    try {
                        const rawMime = buildMimeRaw(payload);
                        const wRes = await this.cloudWorkerFetch('/jobs', {
                            method: 'POST',
                            bodyObj: {
                                id: schedId,
                                sendAt: sendAtMs,
                                createdAt: Date.now(),
                                accountEmail: payload.fromEmail,
                                threadId: payload.threadId || null,
                                draftId: payload.draftId || null,
                                draftMessageId: payload.draftMessageId || null,
                                raw: rawMime,
                                meta: slimPayload
                            }
                        });
                        if (wRes.ok) {
                            cloudQueued = true;
                        }
                    } catch (_) {}
                }

                if (!Array.isArray(this.meta.scheduled)) this.meta.scheduled = [];
                this.meta.scheduled.push({
                    id: schedId,
                    sendAt: sendAtMs,
                    createdAt: Date.now(),
                    accountEmail: payload.fromEmail,
                    cloudQueued,
                    payload: slimPayload
                });

                await this.persistScheduledPayloadsMap();
                this.saveMeta(true);
                this.armScheduledSendTimer();

                this.closeModal('scheduleModal');
                if (this.scheduleTarget === 'compose') this.closeCompose();
                else this.closeInlineReplyBox(true);

                this.renderSidebar();
                if (this.currentFolder === 'scheduled') {
                    this.threads = this.buildScheduledVirtualThreads();
                    this.renderThreadList();
                }

                const modeTag = cloudQueued ? ' (24/7 Cloud Offline active)' : '';
                this.toast(`Scheduled for ${formatInboxDateTime(sendAtMs)}${modeTag}`, () => {
                    this.undoScheduledSend(schedId);
                });
            },

            scheduleInHours(hrs) { this.commitSchedule(Date.now() + hrs * 3600 * 1000); },

            scheduleTomorrowMorning() {
                const d = new Date();
                d.setDate(d.getDate() + 1);
                d.setHours(9, 0, 0, 0);
                this.commitSchedule(d.getTime());
            },

            scheduleCustom() {
                const dVal = (document.getElementById('schedDateIn')?.value || '').trim();
                const tVal = (document.getElementById('schedTimeIn')?.value || '').trim();
                if (!dVal || !tVal) {
                    this.toast(!dVal && !tVal ? 'Select a date & time or choose from Quick Schedule Options' : (!dVal ? 'Please select a send date' : 'Please select a send time'));
                    return;
                }
                const targetMs = this.parseManualScheduleInputsMs();
                if (!targetMs || targetMs <= Date.now() + 5000) {
                    this.toast('Please pick a future date and time');
                    return;
                }
                this.commitSchedule(targetMs);
            },

            removeScheduledRecordPermanently(schedId) {
                if (!schedId) return null;
                const item = (this.meta.scheduled || []).find(s => s && s.id === schedId) || null;
                const fullPayload = item ? this.resolveScheduledItemFullPayload(item) : (this._scheduledPayloadsMap?.get?.(schedId) || null);

                this.meta.scheduled = (this.meta.scheduled || []).filter(s => s && s.id !== schedId);
                const delSet = new Set(this.meta.deletedScheduledIds || []);
                delSet.add(schedId);
                this.meta.deletedScheduledIds = [...delSet].slice(-400);

                if (this._scheduledPayloadsMap) this._scheduledPayloadsMap.delete(schedId);
                this.persistScheduledPayloadsMap();
                this.saveMeta(true);
                this.armScheduledSendTimer();

                const closedActive = Boolean(this.activeKey && this.activeKey.endsWith(`::sched_${schedId}`));
                if (closedActive) {
                    this.activeKey = null;
                    this.readerOnlyMode = false;
                }
                this.minimizedThreads = (this.minimizedThreads || []).filter(k => !k.endsWith(`::sched_${schedId}`));
                for (const k of [...this.selectedKeys]) {
                    if (k.endsWith(`::sched_${schedId}`)) this.selectedKeys.delete(k);
                }

                if (this.currentFolder === 'scheduled') {
                    this.threads = this.buildScheduledVirtualThreads();
                    this.updateSplitPaneLayout();
                    this.renderThreadList();
                } else if (closedActive) {
                    this.updateSplitPaneLayout();
                }
                this.renderSidebar();
                this.renderMinimizedDock();
                return fullPayload;
            },

            async undoScheduledSend(schedId) {
                await this.ensureScheduledPayloadsHydrated();
                const existingItem = (this.meta.scheduled || []).find(s => s && s.id === schedId);
                if (existingItem?.cloudQueued && this.hasCloudWorkerConfigured()) {
                    const delRes = await this.cloudWorkerFetch(`/jobs/${encodeURIComponent(schedId)}`, { method: 'DELETE' }).catch(() => null);
                    if (delRes?.data?.alreadySent) {
                        this.removeScheduledRecordPermanently(schedId);
                        this.toast('Message was already sent by 24/7 Cloud Worker');
                        return;
                    }
                }
                const restoredPayload = this.removeScheduledRecordPermanently(schedId);
                if (!restoredPayload) {
                    this.toast('Scheduled message was already sent or removed');
                    return;
                }
                this.openCompose({
                    fromEmail: restoredPayload.fromEmail,
                    to: restoredPayload.to || '',
                    cc: restoredPayload.cc || '',
                    bcc: restoredPayload.bcc || '',
                    subject: restoredPayload.subject || '',
                    bodyHtml: restoredPayload.htmlBody || '<p><br></p>',
                    attachments: Array.isArray(restoredPayload.attachments) ? restoredPayload.attachments : [],
                    threadId: restoredPayload.threadId || null,
                    draftId: restoredPayload.draftId || null,
                    draftMessageId: restoredPayload.draftMessageId || null,
                    compositeKey: restoredPayload.compositeKey || null,
                    inReplyTo: restoredPayload.inReplyTo || '',
                    references: restoredPayload.references || '',
                    quotedReplyHtml: restoredPayload.quotedReplyHtml || ''
                });
                this.toast('Scheduled send canceled — restored to Compose');
            },

            async deleteScheduledSend(schedId, skipConfirm = false) {
                await this.ensureScheduledPayloadsHydrated();
                const item = (this.meta.scheduled || []).find(s => s && s.id === schedId);
                if (!item) return;
                const subj = item.payload?.subject || '(No Subject)';
                const wasCloud = Boolean(item.cloudQueued);
                const doDelete = async () => {
                    if (wasCloud && this.hasCloudWorkerConfigured()) {
                        await this.cloudWorkerFetch(`/jobs/${encodeURIComponent(schedId)}`, { method: 'DELETE' }).catch(() => null);
                    }
                    this.removeScheduledRecordPermanently(schedId);
                    this.toast(`Deleted scheduled message "${subj}"`);
                };
                if (skipConfirm) {
                    doDelete();
                } else {
                    this.confirm('Delete Scheduled Message?', `Cancel and permanently delete "${subj}" from your Scheduled sending list?`, doDelete);
                }
            },

            undoActiveScheduledFromReader() {
                const t = this.threads.find(x => x.compositeKey === this.activeKey);
                const sid = t?._scheduledId || (this.activeKey?.includes('::sched_') ? this.activeKey.split('::sched_')[1] : '');
                if (sid) this.undoScheduledSend(sid);
            },

            deleteActiveScheduledFromReader() {
                const t = this.threads.find(x => x.compositeKey === this.activeKey);
                const sid = t?._scheduledId || (this.activeKey?.includes('::sched_') ? this.activeKey.split('::sched_')[1] : '');
                if (sid) this.deleteScheduledSend(sid, false);
            },

            async dispatchDueScheduled() {
                if (this._dispatchingScheduled || !this.accounts.length) return;
                if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                    this.armScheduledSendTimer();
                    return;
                }
                await this.ensureScheduledPayloadsHydrated();
                if (!this._inFlightScheduledIds) this._inFlightScheduledIds = new Set();

                const now = Date.now();
                const delSet = new Set(this.meta.deletedScheduledIds || []);
                const due = (this.meta.scheduled || []).filter(s =>
                    s && s.id &&
                    !delSet.has(s.id) &&
                    !this._inFlightScheduledIds.has(s.id) &&
                    Number(s.sendAt || 0) <= now &&
                    Number(s._retryAfter || 0) <= now
                );

                if (!due.length) {
                    this.armScheduledSendTimer();
                    return;
                }

                this._dispatchingScheduled = true;
                try {
                    for (const item of due) {
                        // Re-verify item wasn't undone/deleted while an earlier due item was sending
                        const stillQueued = (this.meta.scheduled || []).some(s => s && s.id === item.id);
                        if (!stillQueued || (this.meta.deletedScheduledIds || []).includes(item.id)) continue;

                        const fullPayload = this.resolveScheduledItemFullPayload(item);
                        const fromEmail = fullPayload?.fromEmail || item.accountEmail || '';
                        const acc = this.accounts.find(a => a.email.toLowerCase() === fromEmail.toLowerCase());
                        if (!acc || !fullPayload?.to) {
                            item._retryAfter = Date.now() + 25000;
                            continue;
                        }

                        this._inFlightScheduledIds.add(item.id);
                        try {
                            // If queued on 24/7 Cloud Worker, trigger atomic /send-now on Worker first so Cron & Browser NEVER double-send!
                            if (item.cloudQueued && this.hasCloudWorkerConfigured()) {
                                const wSend = await this.cloudWorkerFetch(`/jobs/${encodeURIComponent(item.id)}/send-now`, { method: 'POST' }).catch(() => null);
                                if (wSend && (wSend.data?.sent || wSend.data?.alreadySent)) {
                                    this.removeScheduledRecordPermanently(item.id);
                                    ['ALL', fromEmail].forEach(sc => {
                                        this.completedViews.delete(this.getViewCacheKey(sc, 'sent', 'ALL', ''));
                                        this.completedViews.delete(this.getViewCacheKey(sc, 'allmail', 'ALL', ''));
                                    });
                                    this.toast(`Sent scheduled mail from ${fromEmail}`);
                                    continue;
                                }
                                // If Worker was reachable and reported an explicit error/lock, let Worker retry next minute rather than double-sending
                                if (wSend && wSend.status > 0 && wSend.status !== 404) {
                                    item._retryAfter = Date.now() + 30000;
                                    continue;
                                }
                            }

                            if (!acc.expiresAt || acc.expiresAt - Date.now() < 6 * 60 * 1000) {
                                await this.silentRenewToken(acc).catch(() => false);
                            }
                            const sentOk = await this.dispatchRawEmail(fullPayload, null, { silentError: false });
                            if (sentOk) {
                                this.removeScheduledRecordPermanently(item.id);
                            } else {
                                item._retryAfter = Date.now() + 20000;
                            }
                        } finally {
                            this._inFlightScheduledIds.delete(item.id);
                        }
                    }
                } finally {
                    this._dispatchingScheduled = false;
                    this.armScheduledSendTimer();
                }
            },

};
