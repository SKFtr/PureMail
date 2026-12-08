// PureMail v45 — Multi-Signatures, Snippets, Multi-Compose Dock, Drafts & Send Queue
import { doc, KEYS, GMAIL_BASE, FastDB, esc, formatInboxDateTime, formatEmailsOnly, compressImg, prepareEmailHtmlForSend, buildMimeRaw, extractPlainVisibleTextFromHtml } from './shared.js';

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

                // Flush immediately to localStorage (0ms) so fresh compose ALWAYS sees latest signature immediately
                try { localStorage.setItem(KEYS.META, JSON.stringify(this.meta)); } catch (_) {}
                this.saveMeta();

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

            async dispatchRawEmail(payload, optHandle = null) {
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
                } catch (err) {
                    if (optHandle) optHandle.rollback();
                    this.toast(`Send failed: ${err.message}`);
                }
            },

            openScheduleModal(target) {
                this.scheduleTarget = target;
                this.openModal('scheduleModal');
            },

            async commitSchedule(sendAtMs) {
                const payload = this.scheduleTarget === 'compose' ? this.buildComposePayload() : await this.buildInlinePayload();
                if (!payload) return;
                if (payload.attachments?.some(a => !a.base64Data)) {
                    payload.attachments = await this.hydrateAttachmentsList(payload.attachments, payload.fromEmail);
                }
                this.meta.scheduled.push({ id: 'sch_' + Date.now(), sendAt: sendAtMs, payload });
                this.saveMeta();
                this.closeModal('scheduleModal');
                if (this.scheduleTarget === 'compose') this.closeCompose();
                else this.closeInlineReplyBox(true);
                this.toast(`Scheduled for ${new Date(sendAtMs).toLocaleString()}`);
            },

            scheduleInHours(hrs) { this.commitSchedule(Date.now() + hrs * 3600 * 1000); },

            scheduleTomorrowMorning() {
                const d = new Date();
                d.setDate(d.getDate() + 1);
                d.setHours(9, 0, 0, 0);
                this.commitSchedule(d.getTime());
            },

            scheduleCustom() {
                const val = document.getElementById('schedDateTime').value;
                if (!val) { this.toast('Pick a date and time'); return; }
                this.commitSchedule(new Date(val).getTime());
            },

            async dispatchDueScheduled() {
                const now = Date.now();
                const due = (this.meta.scheduled || []).filter(s => s.sendAt <= now);
                if (!due.length) return;
                this.meta.scheduled = this.meta.scheduled.filter(s => s.sendAt > now);
                this.saveMeta();
                for (const item of due) await this.dispatchRawEmail(item.payload);
            },

};
