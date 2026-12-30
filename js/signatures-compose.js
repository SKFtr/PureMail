// PureMail v45 — Multi-Signatures, Snippets, Multi-Compose Dock, Drafts & Send Queue
import { doc, KEYS, GMAIL_BASE, PALETTE, FastDB, esc, formatInboxDateTime, extractEmailsFromHeader, formatEmailsOnly, renderAvatar, compressImg, prepareEmailHtmlForSend, buildMimeRaw, extractPlainVisibleTextFromHtml, safeSetLocalStorage } from './shared.js?v=58';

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

            ensureReadymadeSnippetsSeeded() {
                this.meta.snippets = Array.isArray(this.meta.snippets) ? this.meta.snippets : [];
                const delSet = new Set(this.meta.deletedSnippetIds || []);
                if (!this.meta.snippetsSeededV71) {
                    const starters = [
                        {
                            id: 'sn_ready_standup',
                            title: 'Daily Standup Update',
                            accountEmail: 'ALL',
                            to: '', cc: '', bcc: '',
                            subject: 'Daily Work Update',
                            html: '<p>Hi Team,</p><ul><li><strong>Yesterday:</strong> Completed priority deliverables.</li><li><strong>Today:</strong> Advancing sprint tasks &amp; reviews.</li><li><strong>Blockers:</strong> None.</li></ul>',
                            updatedAt: Date.now()
                        },
                        {
                            id: 'sn_ready_followup',
                            title: 'Follow-up & Next Steps',
                            accountEmail: 'ALL',
                            to: '', cc: '', bcc: '',
                            subject: 'Follow-up & Next Steps',
                            html: '<p>Hi,</p><p>Following up on our discussion — here are the agreed action items and next steps:</p><ol><li>Action item 1</li><li>Action item 2</li></ol>',
                            updatedAt: Date.now()
                        }
                    ];
                    starters.forEach(st => {
                        if (!delSet.has(st.id) && !this.meta.snippets.some(x => x.id === st.id)) {
                            this.meta.snippets.push(st);
                        }
                    });
                    this.meta.snippetsSeededV71 = true;
                    this.saveMeta(false, false);
                }
                this.renderSnippetBars();
            },

            extractCleanSnippetBodyWithoutSignature(rawHtml) {
                if (!rawHtml) return '';
                try {
                    const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
                    doc.querySelectorAll('[data-pm-sig], .pm-fwd-history, #editorImgResizeOverlay, [data-pm-paste-start], [data-pm-paste-end], [data-pm-paste-b]').forEach(el => el.remove());
                    doc.querySelectorAll('.pm-selected-img').forEach(el => el.classList.remove('pm-selected-img'));

                    const isVisuallyBlank = (nd) => {
                        if (!nd) return false;
                        if (nd.nodeType === 3) return !nd.textContent.replace(/[\s\u00a0\u200B-\u200D\u2060\uFEFF]+/g, '');
                        if (nd.nodeType !== 1) return true;
                        if (nd.tagName === 'BR') return true;
                        if (nd.querySelector?.('img, table, hr, svg, iframe')) return false;
                        return !(nd.textContent || '').replace(/[\s\u00a0\u200B-\u200D\u2060\uFEFF]+/g, '');
                    };

                    while (doc.body.firstChild && isVisuallyBlank(doc.body.firstChild)) {
                        doc.body.firstChild.remove();
                    }
                    while (doc.body.lastChild && isVisuallyBlank(doc.body.lastChild)) {
                        doc.body.lastChild.remove();
                    }
                    const firstEl = doc.body.firstElementChild;
                    if (firstEl) {
                        while (firstEl.firstChild && (firstEl.firstChild.nodeName === 'BR' || (firstEl.firstChild.nodeType === 3 && !firstEl.firstChild.textContent.replace(/[\s\u00a0]+/g, '')))) {
                            firstEl.firstChild.remove();
                        }
                        firstEl.style.marginTop = '0px';
                        firstEl.style.paddingTop = '0px';
                    }
                    return doc.body.innerHTML.trim();
                } catch (_) {
                    return String(rawHtml).trim();
                }
            },

            openSavedSnippetsThread(sourceKind = 'workspace') {
                this.closeAllPopovers();
                this._snippetModalSourceKind = sourceKind;
                this.showSavedSnippetsListView();
                this.openModal('snippetModal');
            },

            quickOpenSaveSnippetFromWorkspace() {
                this.openSavedSnippetsThread('workspace');
            },

            showSavedSnippetsListView() {
                document.getElementById('snippetListSection')?.classList.remove('hidden');
                document.getElementById('snippetFormSection')?.classList.add('hidden');
                document.getElementById('snBackToListBtn')?.classList.add('hidden');
                document.getElementById('snSaveMoreCornerBtn')?.classList.remove('hidden');
                const hd = document.getElementById('snippetModalHeading');
                if (hd) {
                    hd.innerHTML = `<i class="ph-bold ph-file-text text-brand-600 shrink-0"></i><span>Saved Snippets</span>`;
                }
                const composeOpen = !document.getElementById('composeModal')?.classList.contains('hidden');
                let composeHasContent = false;
                if (composeOpen) {
                    const sub = (document.getElementById('compSubject')?.value || '').trim();
                    const to = this.getRecipientFieldValue('compTo');
                    const bodyTxt = extractPlainVisibleTextFromHtml(this.extractCleanSnippetBodyWithoutSignature(document.getElementById('composeEditor')?.innerHTML || '')).trim();
                    composeHasContent = Boolean(sub || to || bodyTxt);
                }
                document.getElementById('snSaveCurrentComposeBar')?.classList.toggle('hidden', !composeHasContent);
                this.renderSnippetModalList();
            },

            openSnippetSaveMoreView() {
                const composeOpen = !document.getElementById('composeModal')?.classList.contains('hidden');
                this.openSnippetEditorModal(null, Boolean(composeOpen));
            },

            renderSnippetModalList() {
                const el = document.getElementById('snippetModalListEl');
                if (!el) return;
                const composeOpen = !document.getElementById('composeModal')?.classList.contains('hidden');
                const inlineOpen = Boolean(this.inlineReplyState?.open);
                const scope = composeOpen
                    ? (document.getElementById('compFrom')?.value || this.accountScope)
                    : (inlineOpen ? (this.getActiveThreadAccountEmail() || this.accountScope) : this.accountScope);
                const list = this.getScopedSnippets(scope);

                if (!list.length) {
                    el.innerHTML = `
                        <div class="py-10 px-4 text-center space-y-2.5">
                            <div class="w-11 h-11 rounded-2xl bg-brand-50 dark:bg-brand-500/15 text-brand-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
                                <i class="ph-bold ph-file-text text-xl"></i>
                            </div>
                            <div class="font-semibold text-slate-700 dark:text-slate-200">No saved snippets yet</div>
                            <div class="text-[11px] text-slate-400">Click <strong>+ Save More</strong> in the top-right corner to save your first reusable mail format.</div>
                        </div>
                    `;
                    return;
                }

                const useLabel = composeOpen ? 'Insert' : (inlineOpen ? 'Insert' : 'Compose');
                el.innerHTML = list.map(s => {
                    const metaLine = [
                        s.to ? `To: ${s.to}` : '',
                        s.subject ? `Subject: ${s.subject}` : ''
                    ].filter(Boolean).join(' • ');
                    const bodyPreview = extractPlainVisibleTextFromHtml(s.html || '').replace(/\s+/g, ' ').trim().slice(0, 120);
                    return `
                        <div class="p-3 rounded-xl bg-slate-50 hover:bg-brand-50/40 dark:bg-slate-800/80 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-start justify-between gap-3 transition-colors">
                            <button type="button" onclick="app.useSnippetFromModal('${esc(s.id)}')" class="min-w-0 flex-1 text-left space-y-0.5">
                                <div class="font-bold text-slate-900 dark:text-white truncate">${esc(s.title)}</div>
                                ${metaLine ? `<div class="text-[11px] font-medium text-brand-600 dark:text-emerald-400 truncate">${esc(metaLine)}</div>` : ''}
                                ${bodyPreview ? `<div class="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">${esc(bodyPreview)}</div>` : ''}
                            </button>
                            <div class="flex items-center gap-1 shrink-0 pt-0.5">
                                <button type="button" onclick="app.useSnippetFromModal('${esc(s.id)}')" class="px-2.5 py-1 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold text-[11px] transition-colors">${useLabel}</button>
                                <button type="button" onclick="app.openSnippetEditorModal('${esc(s.id)}')" class="p-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-200 hover:text-brand-600" title="Edit snippet"><i class="ph-bold ph-pencil-simple text-xs"></i></button>
                                <button type="button" onclick="app.deleteSnippet('${esc(s.id)}')" class="p-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-rose-600" title="Delete snippet"><i class="ph-bold ph-trash text-xs"></i></button>
                            </div>
                        </div>
                    `;
                }).join('');
            },

            useSnippetFromModal(id) {
                const sn = (this.meta.snippets || []).find(s => s.id === id);
                if (!sn) return;
                const composeOpen = !document.getElementById('composeModal')?.classList.contains('hidden');
                const inlineOpen = Boolean(this.inlineReplyState?.open);
                this.closeModal('snippetModal');

                if (composeOpen || this._snippetModalSourceKind === 'compose') {
                    if (!composeOpen) this.openCompose();
                    this.applySavedSnippet(id, 'compose');
                } else if (inlineOpen || this._snippetModalSourceKind === 'inline') {
                    this.applySavedSnippet(id, 'inline');
                } else {
                    this.openCompose();
                    this.applySavedSnippet(id, 'compose');
                }
            },

            saveSnippetFromSigModal() {
                const activeSc = this.sigStudioState?.activeScope || this.accountScope || 'ALL';
                const accEmail = activeSc === 'GLOBAL' ? 'ALL' : activeSc;
                const title = document.getElementById('snippetNameIn').value.trim() || `Snippet ${(this.meta.snippets || []).length + 1}`;
                const html = this.extractCleanSnippetBodyWithoutSignature(document.getElementById('sigEditor').innerHTML);
                if (!html) { this.toast('Write snippet body content first'); return; }
                this.meta.snippets.unshift({ id: 'sn_' + Date.now(), title, to: '', cc: '', bcc: '', subject: '', html, accountEmail: accEmail, updatedAt: Date.now() });
                document.getElementById('snippetNameIn').value = '';
                this.saveMeta(true);
                this.renderSigModalSnippets();
                this.renderSnippetBars();
                this.toast(`Saved snippet "${title}"`);
            },

            saveCurrentComposeSnippet(stayInSnippetList = false) {
                const to = this.getRecipientFieldValue('compTo');
                const cc = this.getRecipientFieldValue('compCc');
                const bcc = this.getRecipientFieldValue('compBcc');
                const subject = (document.getElementById('compSubject')?.value || '').trim();
                const cleanHtml = this.extractCleanSnippetBodyWithoutSignature(this.serializeEditorHtmlForDelivery(document.getElementById('composeEditor')?.innerHTML || ''));
                if (!cleanHtml && !subject && !to && !cc && !bcc) {
                    this.toast('Add recipient, subject, or message body before saving a snippet');
                    return;
                }
                const fromEmail = document.getElementById('compFrom')?.value || (this.accountScope !== 'ALL' ? this.accountScope : 'ALL');
                const plainBodyTitle = extractPlainVisibleTextFromHtml(cleanHtml).trim().slice(0, 28);
                const title = subject ? subject.slice(0, 38) : (plainBodyTitle || `Saved Format ${(this.meta.snippets || []).length + 1}`);
                this.meta.snippets.unshift({
                    id: 'sn_' + Date.now(),
                    title,
                    to, cc, bcc,
                    subject,
                    html: cleanHtml,
                    accountEmail: fromEmail,
                    updatedAt: Date.now()
                });
                this.saveMeta(true);
                this.renderSnippetBars();
                this.renderSigModalSnippets();
                if (stayInSnippetList) {
                    this.renderSnippetModalList();
                }
                this.toast(`Saved "${title}" (Recipient, Subject & Body — signature kept separate)`);
            },

            openSnippetEditorModal(snippetId = null, prefillFromOpenCompose = false) {
                this.closeAllPopovers();
                const existing = snippetId ? (this.meta.snippets || []).find(s => s.id === snippetId) : null;
                document.getElementById('snippetListSection')?.classList.add('hidden');
                document.getElementById('snippetFormSection')?.classList.remove('hidden');
                document.getElementById('snBackToListBtn')?.classList.remove('hidden');
                document.getElementById('snSaveMoreCornerBtn')?.classList.add('hidden');
                document.getElementById('snEditId').value = existing ? existing.id : '';
                const hd = document.getElementById('snippetModalHeading');
                if (hd) {
                    hd.innerHTML = `<i class="ph-bold ph-file-text text-brand-600 shrink-0"></i><span>${existing ? 'Edit Saved Snippet Format' : 'Save New Snippet Format'}</span>`;
                }

                const composeOpen = !document.getElementById('composeModal')?.classList.contains('hidden');
                const useComp = Boolean(!existing && prefillFromOpenCompose && composeOpen);
                const initTo = existing ? (existing.to || '') : (useComp ? this.getRecipientFieldValue('compTo') : '');
                const initCc = existing ? (existing.cc || '') : (useComp ? this.getRecipientFieldValue('compCc') : '');
                const initBcc = existing ? (existing.bcc || '') : (useComp ? this.getRecipientFieldValue('compBcc') : '');
                const initSub = existing ? (existing.subject || '') : (useComp ? (document.getElementById('compSubject')?.value || '').trim() : '');
                const initHtml = existing
                    ? this.extractCleanSnippetBodyWithoutSignature(existing.html || '')
                    : (useComp ? this.extractCleanSnippetBodyWithoutSignature(this.serializeEditorHtmlForDelivery(document.getElementById('composeEditor')?.innerHTML || '')) : '');

                document.getElementById('snTitleIn').value = existing ? (existing.title || '') : (initSub ? initSub.slice(0, 38) : '');
                document.getElementById('snSubjectIn').value = initSub;
                this.setSnippetRecipientFieldValue('snTo', initTo);
                this.setSnippetRecipientFieldValue('snCc', initCc);
                this.setSnippetRecipientFieldValue('snBcc', initBcc);
                const snEd = document.getElementById('snippetEditor');
                if (snEd) snEd.innerHTML = initHtml || '';
                this.bindSnippetRecipientAutocomplete?.();
                this.openModal('snippetModal');
                setTimeout(() => document.getElementById('snTitleIn')?.focus(), 40);
            },

            saveSnippetModalForm(e) {
                e.preventDefault();
                const editId = document.getElementById('snEditId').value.trim();
                const title = document.getElementById('snTitleIn').value.trim();
                if (!title) return;
                const subject = document.getElementById('snSubjectIn').value.trim();
                ['snTo', 'snCc', 'snBcc'].forEach(fid => this.commitPendingRecipientInput(fid));
                const to = this.getSnippetRecipientFieldValue('snTo');
                const cc = this.getSnippetRecipientFieldValue('snCc');
                const bcc = this.getSnippetRecipientFieldValue('snBcc');
                const html = this.extractCleanSnippetBodyWithoutSignature(this.serializeEditorHtmlForDelivery(document.getElementById('snippetEditor')?.innerHTML || ''));
                const accScope = document.getElementById('compFrom')?.value || (this.accountScope !== 'ALL' ? this.accountScope : 'ALL');

                const idx = editId ? (this.meta.snippets || []).findIndex(s => s.id === editId) : -1;
                if (idx >= 0) {
                    this.meta.snippets[idx] = { ...this.meta.snippets[idx], title, to, cc, bcc, subject, html, updatedAt: Date.now() };
                } else {
                    this.meta.snippets.unshift({ id: 'sn_' + Date.now(), title, to, cc, bcc, subject, html, accountEmail: accScope, updatedAt: Date.now() });
                }
                this.saveMeta(true);
                this.renderSnippetBars();
                this.renderSigModalSnippets();
                this.showSavedSnippetsListView();
                this.toast(idx >= 0 ? `Updated format "${title}"` : `Saved format "${title}"`);
            },

            deleteSnippet(id) {
                this.meta.snippets = (this.meta.snippets || []).filter(s => s.id !== id);
                this.meta.deletedSnippetIds = [...new Set([...(this.meta.deletedSnippetIds || []), id])].slice(-300);
                this.saveMeta(true);
                this.renderSigModalSnippets();
                this.renderSnippetBars();
                this.renderSnippetModalList?.();
                const menu = document.getElementById('savedSnippetsPopover');
                if (menu && !menu.classList.contains('hidden')) {
                    this.toggleSavedSnippetsMenu(this._activeSnippetMenuKind || 'compose', this._activeSnippetMenuBtn, true);
                }
            },

            renderSigModalSnippets() {
                const el = document.getElementById('sigSnippetsList');
                if (!el) return;
                const sigSc = this.sigStudioState?.activeScope;
                const list = (!sigSc || sigSc === 'GLOBAL') ? (this.meta.snippets || []) : this.getScopedSnippets(sigSc);
                el.innerHTML = list.map(s => `
                    <div class="p-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2">
                        <div class="min-w-0 flex-1">
                            <div class="truncate font-semibold">${esc(s.title)}</div>
                            ${(s.subject || s.to) ? `<div class="text-[10px] text-slate-400 truncate">${esc([s.to ? `To: ${s.to}` : '', s.subject ? `Subject: ${s.subject}` : ''].filter(Boolean).join(' • '))}</div>` : ''}
                        </div>
                        <div class="flex items-center gap-1 shrink-0">
                            <button type="button" onclick="app.openSnippetEditorModal('${esc(s.id)}')" class="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 hover:text-brand-600" title="Edit format"><i class="ph-bold ph-pencil-simple"></i></button>
                            <button type="button" onclick="app.deleteSnippet('${esc(s.id)}')" class="p-1 rounded hover:bg-rose-50 dark:hover:bg-rose-500/15 text-slate-400 hover:text-rose-500" title="Delete format"><i class="ph-bold ph-trash"></i></button>
                        </div>
                    </div>
                `).join('');
            },

            renderSnippetBars() {
                const compScope = document.getElementById('compFrom')?.value || this.accountScope;
                const cnt = this.getScopedSnippets(compScope).length;
                const badge = document.getElementById('compSavedSnippetCount');
                if (badge) badge.textContent = cnt;
            },

            toggleSavedSnippetsMenu(targetKind = 'compose', btnEl = null, forceRefresh = false) {
                const menu = document.getElementById('savedSnippetsPopover');
                if (!menu) return;
                const anchor = btnEl || document.getElementById(targetKind === 'compose' ? 'compSavedSnippetBtn' : 'inlineSavedSnippetBtn');
                if (!forceRefresh) {
                    const wasHidden = menu.classList.contains('hidden');
                    this.closeAllPopovers();
                    if (!wasHidden) return;
                }
                this._activeSnippetMenuKind = targetKind;
                this._activeSnippetMenuBtn = anchor;
                this._floatingMenuOpenedAt = Date.now();

                const scope = targetKind === 'compose'
                    ? (document.getElementById('compFrom')?.value || this.accountScope)
                    : (this.getActiveThreadAccountEmail() || this.accountScope);
                const list = this.getScopedSnippets(scope);

                const itemsHtml = list.length ? list.map(s => {
                    const metaBits = [
                        s.to ? `To: ${s.to}` : '',
                        s.subject ? `Subject: ${s.subject}` : ''
                    ].filter(Boolean).join(' • ');
                    const bodyPreview = extractPlainVisibleTextFromHtml(s.html || '').replace(/\s+/g, ' ').trim().slice(0, 68);
                    return `
                        <div class="px-2.5 py-2 hover:bg-slate-50 dark:hover:bg-slate-800/80 flex items-start justify-between gap-2 border-b border-slate-100 dark:border-slate-800/60 last:border-b-0">
                            <button type="button" onclick="app.applySavedSnippet('${esc(s.id)}','${targetKind}')" class="min-w-0 flex-1 text-left">
                                <div class="font-semibold text-slate-800 dark:text-slate-100 truncate">${esc(s.title)}</div>
                                ${metaBits ? `<div class="text-[10.5px] text-brand-600 dark:text-emerald-400 truncate">${esc(metaBits)}</div>` : ''}
                                ${bodyPreview ? `<div class="text-[10.5px] text-slate-400 truncate">${esc(bodyPreview)}</div>` : ''}
                            </button>
                            <div class="flex items-center gap-0.5 shrink-0 pt-0.5">
                                <button type="button" onclick="event.stopPropagation();app.openSnippetEditorModal('${esc(s.id)}')" class="p-1.5 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-500 hover:text-brand-600" title="Edit format"><i class="ph-bold ph-pencil-simple text-xs"></i></button>
                                <button type="button" onclick="event.stopPropagation();app.deleteSnippet('${esc(s.id)}')" class="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-500/15 text-slate-400 hover:text-rose-600" title="Delete format"><i class="ph-bold ph-trash text-xs"></i></button>
                            </div>
                        </div>
                    `;
                }).join('') : `<div class="px-3 py-4 text-center text-slate-400">No saved snippet formats yet.</div>`;

                menu.innerHTML = `
                    <div class="px-3 py-1.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                        <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Saved Snippets</span>
                        <button type="button" onclick="app.openSnippetEditorModal(null, ${targetKind === 'compose'})" class="px-2 py-0.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-[10.5px] font-semibold inline-flex items-center gap-1 transition-colors"><i class="ph-bold ph-plus text-[9px]"></i><span>Save More</span></button>
                    </div>
                    <div class="max-h-64 overflow-y-auto">${itemsHtml}</div>
                    ${targetKind === 'compose' ? `
                    <div class="p-1.5 border-t border-slate-100 dark:border-slate-800">
                        <button type="button" onclick="app.closeAllPopovers();app.saveCurrentComposeSnippet()" class="w-full px-2.5 py-1.5 rounded-xl bg-brand-50 hover:bg-brand-600 text-brand-700 hover:text-white dark:bg-brand-500/15 dark:text-emerald-300 dark:hover:bg-emerald-600 dark:hover:text-white font-semibold flex items-center justify-center gap-1.5 transition-colors">
                            <i class="ph-bold ph-floppy-disk"></i><span>Save Current Mail as Snippet</span>
                        </button>
                    </div>` : ''}
                `;
                this.positionFloatingPopover(menu, anchor, targetKind !== 'compose', 310);
            },

            stripLeadingBlankNodesInEditor(ed) {
                if (!ed) return;
                while (ed.firstChild) {
                    const fc = ed.firstChild;
                    if (fc.nodeType === 1 && (fc.hasAttribute('data-pm-sig') || fc.classList.contains('pm-fwd-history'))) break;
                    if (fc.nodeType === 3) {
                        if (!fc.textContent.replace(/[\s\u00a0\u200B-\u200D\u2060\uFEFF]+/g, '')) {
                            fc.remove();
                            continue;
                        }
                        fc.textContent = fc.textContent.replace(/^[\s\u00a0]+/, '');
                        break;
                    }
                    if (fc.nodeType === 1) {
                        if (fc.tagName === 'BR') {
                            fc.remove();
                            continue;
                        }
                        if (!fc.querySelector('img, table, hr, svg, iframe') && !(fc.textContent || '').replace(/[\s\u00a0\u200B-\u200D\u2060\uFEFF]+/g, '')) {
                            fc.remove();
                            continue;
                        }
                        while (fc.firstChild && (fc.firstChild.nodeName === 'BR' || (fc.firstChild.nodeType === 3 && !fc.firstChild.textContent.replace(/[\s\u00a0]+/g, '')))) {
                            fc.firstChild.remove();
                        }
                        fc.style.marginTop = '0px';
                        fc.style.paddingTop = '0px';
                    }
                    break;
                }
            },

            applySavedSnippet(id, targetKind = 'compose') {
                const sn = (this.meta.snippets || []).find(s => s.id === id);
                if (!sn) return;
                this.closeAllPopovers();
                const cleanBody = this.extractCleanSnippetBodyWithoutSignature(sn.html || '');

                if (targetKind === 'compose') {
                    if (sn.to) this.setRecipientFieldValue('compTo', sn.to);
                    if (sn.cc) {
                        this.setRecipientFieldValue('compCc', sn.cc);
                        document.getElementById('compCcRow')?.classList.remove('hidden');
                    }
                    if (sn.bcc) {
                        this.setRecipientFieldValue('compBcc', sn.bcc);
                        document.getElementById('compBccRow')?.classList.remove('hidden');
                    }
                    this.syncAddrToggleBtnStates();
                    if (sn.subject !== undefined && sn.subject !== '') {
                        document.getElementById('compSubject').value = sn.subject;
                    }
                    const ed = document.getElementById('composeEditor');
                    const fromEmail = document.getElementById('compFrom')?.value || this.accounts[0]?.email || '';
                    const existingSig = ed.querySelector('[data-pm-sig]')?.outerHTML
                        || (this.activeComposeSigId === 'NONE' ? '' : this.getSignatureBlockHtml(fromEmail, 'new', this.activeComposeSigId));
                    const existingFwd = ed.querySelector('.pm-fwd-history')?.outerHTML || '';
                    ed.innerHTML = `${cleanBody}${existingSig || ''}${existingFwd}`;
                    this.stripLeadingBlankNodesInEditor(ed);
                    this.updateComposeTitle();
                    this.syncActiveComposeSessionFromDOM();
                    ed.focus();
                } else {
                    if (this.replyMode === 'forward') {
                        if (sn.to) this.setRecipientFieldValue('inlineFwdTo', sn.to);
                        if (sn.cc) {
                            this.setRecipientFieldValue('inlineFwdCc', sn.cc);
                            document.getElementById('inlineFwdCcRow')?.classList.remove('hidden');
                        }
                        if (sn.bcc) {
                            this.setRecipientFieldValue('inlineFwdBcc', sn.bcc);
                            document.getElementById('inlineFwdBccRow')?.classList.remove('hidden');
                        }
                        this.syncAddrToggleBtnStates();
                    }
                    const ed = document.getElementById('inlineReplyEditor');
                    this.stripLeadingBlankNodesInEditor(ed);
                    const anchor = ed.querySelector('[data-pm-sig], .pm-fwd-history');
                    if (anchor && cleanBody) {
                        anchor.insertAdjacentHTML('beforebegin', cleanBody);
                    } else if (cleanBody) {
                        ed.insertAdjacentHTML('afterbegin', cleanBody);
                    }
                    this.stripLeadingBlankNodesInEditor(ed);
                    ed.focus();
                }
                this.toast(`Applied snippet "${sn.title}"`);
            },

            insertSnippet(id, editorId) {
                this.applySavedSnippet(id, editorId === 'inlineReplyEditor' ? 'inline' : 'compose');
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
                        ed.querySelectorAll('[data-pm-color], [data-pm-fontsize], [data-pm-font], [style*="color"], [style*="font-size"], [style*="font-family"]').forEach(el => {
                            if (r.intersectsNode(el)) {
                                el.style.color = '';
                                el.style.removeProperty('--pm-fg');
                                el.style.fontSize = '';
                                el.style.fontFamily = '';
                                el.removeAttribute('data-pm-color');
                                el.removeAttribute('data-pm-fontsize');
                                el.removeAttribute('data-pm-font');
                            }
                        });
                    }
                    if (this.editorActiveFontFamily) this.editorActiveFontFamily[editorId] = 'sans';
                    this.refreshEditorToolbarReadout(editorId);
                    this.syncEditorFontReadout?.(editorId);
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
                    requestAnimationFrame(() => {
                        const ed = document.getElementById(editorId);
                        const img = (this.selectedImg && ed?.contains(this.selectedImg))
                            ? this.selectedImg
                            : ed?.querySelector('img.pm-selected-img, img:last-of-type');
                        if (img) this.selectEditorImage(img, editorId);
                    });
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
                const initRemovedKeys = Array.isArray(prefill.removedAttKeys) ? [...prefill.removedAttKeys] : [];
                this.composeRemovedAttKeys = new Set(initRemovedKeys);
                const newSession = {
                    id: newId,
                    fromEmail: defaultFrom,
                    to: formatEmailsOnly(prefill.to || ''),
                    cc: formatEmailsOnly(prefill.cc || ''),
                    bcc: formatEmailsOnly(prefill.bcc || ''),
                    subject: prefill.subject || '',
                    sigId: resolvedDefaultSig?.id || null,
                    bodyHtml: prefill.bodyHtml ?? `<p><br></p>${freshSigHtml}`,
                    attachments: prefill.attachments ? prefill.attachments.map(a => ({ ...a })) : [],
                    removedAttKeys: initRemovedKeys,
                    fwdChain: prefill.fwdChain || null,
                    replyMeta: {
                        threadId: prefill.threadId || null,
                        sourceThreadAccount: prefill.sourceThreadAccount || defaultFrom || null,
                        originalBaseSubject: prefill.originalBaseSubject || '',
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
                this.renderSnippetBars();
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

            attachFiles(event) {
                const files = Array.from(event.target.files || []);
                if (!files.length) return;
                let remaining = files.length;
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
                        remaining--;
                        this.renderCompAtts({ focusLatest: remaining <= 0 });
                    };
                    r.readAsDataURL(f);
                });
                event.target.value = '';
            },

            removeComposeAttachment(idx) {
                const removed = this.composeAtts[idx];
                if (!removed) return;
                if (!(this.composeRemovedAttKeys instanceof Set)) {
                    this.composeRemovedAttKeys = new Set();
                }
                if (removed._attUid) this.composeRemovedAttKeys.add(removed._attUid);
                if (removed.messageId || removed.attachmentId || removed.name) {
                    this.composeRemovedAttKeys.add(`${removed.messageId || ''}::${removed.attachmentId || ''}::${removed.name || ''}`);
                }
                this.composeAtts.splice(idx, 1);
                this.renderCompAtts();
            },

            renderCompAtts(opts = {}) {
                const listEl = document.getElementById('compAttList');
                if (!listEl) return;
                const lastIdx = this.composeAtts.length - 1;
                listEl.innerHTML = this.composeAtts.map((a, i) => `
                    <span tabindex="-1" data-comp-att-idx="${i}" class="${(opts.focusLatest && i === lastIdx) ? 'pm-att-just-added ' : ''}inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs outline-none">
                        <i class="ph ph-paperclip text-brand-600"></i>
                        <button type="button" onclick="app.previewDraftAttachment('compose', ${i})" class="truncate max-w-[150px] font-medium hover:underline text-left">${esc(a.name)}</button>
                        <span class="text-[10px] text-slate-400">(${esc(a.size || '')})</span>
                        <button type="button" onclick="app.previewDraftAttachment('compose', ${i})" class="px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-semibold">Show</button>
                        <button type="button" onclick="app.removeComposeAttachment(${i})" class="text-slate-400 hover:text-rose-500 ml-0.5" title="Remove"><i class="ph-bold ph-x text-[10px]"></i></button>
                    </span>
                `).join('');
                this.syncActiveComposeSessionFromDOM();

                if (opts.focusLatest && this.composeAtts.length > 0) {
                    const jumpToAtt = () => {
                        const csa = document.getElementById('composeScrollArea');
                        if (csa) csa.scrollTo({ top: csa.scrollHeight, behavior: 'smooth' });
                        const chip = listEl.querySelector(`[data-comp-att-idx="${lastIdx}"]`);
                        chip?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                        chip?.focus({ preventScroll: true });
                    };
                    requestAnimationFrame(() => {
                        jumpToAtt();
                        setTimeout(jumpToAtt, 70);
                    });
                }
            },

            getEditorFontCatalog() {
                return [
                    { id: 'sans', label: 'Sans Serif', note: 'Default', stack: "Arial, Helvetica, sans-serif" },
                    { id: 'inter', label: 'Inter', note: 'Modern UI', stack: "'Inter', 'Segoe UI', Arial, sans-serif" },
                    { id: 'roboto', label: 'Roboto', note: 'Clean Sans', stack: "'Roboto', Arial, Helvetica, sans-serif" },
                    { id: 'verdana', label: 'Verdana', note: 'Wide Sans', stack: "Verdana, Geneva, sans-serif" },
                    { id: 'trebuchet', label: 'Trebuchet MS', note: 'Humanist', stack: "'Trebuchet MS', Helvetica, sans-serif" },
                    { id: 'tahoma', label: 'Tahoma', note: 'Compact', stack: "Tahoma, Geneva, sans-serif" },
                    { id: 'georgia', label: 'Georgia', note: 'Classic Serif', stack: "Georgia, 'Times New Roman', serif" },
                    { id: 'times', label: 'Times New Roman', note: 'Formal Serif', stack: "'Times New Roman', Times, serif" },
                    { id: 'garamond', label: 'Garamond', note: 'Book Serif', stack: "'EB Garamond', Garamond, Georgia, serif" },
                    { id: 'merriweather', label: 'Merriweather', note: 'Editorial', stack: "'Merriweather', Georgia, serif" },
                    { id: 'playfair', label: 'Playfair Display', note: 'Executive', stack: "'Playfair Display', Georgia, serif" },
                    { id: 'monospace', label: 'Courier Mono', note: 'Fixed Width', stack: "'Fira Code', 'Courier New', Courier, monospace" }
                ];
            },

            toggleFontFamilyMenu(editorId = 'composeEditor', btnEl = null) {
                const pop = document.getElementById('editorFontPopover');
                if (!pop) return;
                const wasHidden = pop.classList.contains('hidden') || this.fontPopoverEditorId !== editorId;
                this.closeAllPopovers();
                if (!wasHidden) return;

                this.fontPopoverEditorId = editorId;
                this._floatingMenuOpenedAt = Date.now();
                const fonts = this.getEditorFontCatalog();
                const activeId = this.editorActiveFontFamily?.[editorId] || 'sans';

                pop.innerHTML = `
                    <div class="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-100 dark:border-slate-800">Font Style (${fonts.length})</div>
                    ${fonts.map(f => {
                        const isSel = f.id === activeId;
                        return `
                            <button type="button" onmousedown="event.preventDefault()" onclick="app.applyEditorFontFamily('${editorId}', '${f.id}')" class="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between gap-2 transition-colors ${isSel ? 'bg-brand-50/80 dark:bg-slate-800 text-brand-700 dark:text-emerald-300 font-semibold' : 'text-slate-700 dark:text-slate-200'}">
                                <span class="truncate text-[12.5px]" style="font-family:${esc(f.stack)};">${esc(f.label)}</span>
                                <span class="flex items-center gap-1 shrink-0">
                                    <span class="text-[9.5px] text-slate-400">${esc(f.note)}</span>
                                    ${isSel ? '<i class="ph-bold ph-check text-brand-600 dark:text-emerald-400 text-[11px]"></i>' : ''}
                                </span>
                            </button>
                        `;
                    }).join('')}
                `;
                const anchor = btnEl || document.getElementById(`${editorId}FontBtn`);
                this.positionFloatingPopover(pop, anchor, false, 240);
            },

            applyEditorFontFamily(editorId = 'composeEditor', fontId = 'sans') {
                const ed = document.getElementById(editorId);
                this.closeAllPopovers();
                if (!ed) return;

                const fonts = this.getEditorFontCatalog();
                const chosen = fonts.find(f => f.id === fontId) || fonts[0];
                if (!this.editorActiveFontFamily) this.editorActiveFontFamily = {};
                this.editorActiveFontFamily[editorId] = chosen.id;
                const lblEl = document.getElementById(`${editorId}FontLabel`);
                if (lblEl) lblEl.textContent = chosen.label;

                let range = this.restoreEditorSelection(editorId);
                const sel = window.getSelection();
                const anc = range ? (range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement) : null;
                if (!range || !ed.contains(range.commonAncestorContainer) || anc?.closest?.('[data-pm-sig], .pm-fwd-history')) {
                    range = this.ensureEditableBodyRange(ed);
                }

                if (range && sel) {
                    sel.removeAllRanges();
                    sel.addRange(range);

                    if (!range.collapsed) {
                        const markerToken = `__PMFONT_${Date.now()}__`;
                        try { document.execCommand('styleWithCSS', false, false); } catch (_) {}
                        document.execCommand('fontName', false, markerToken);

                        let replacedAny = false;
                        ed.querySelectorAll('font').forEach(fnEl => {
                            if (fnEl.getAttribute('face') === markerToken || range.intersectsNode(fnEl)) {
                                const sp = document.createElement('span');
                                sp.setAttribute('data-pm-font', chosen.id);
                                sp.style.fontFamily = chosen.stack;
                                while (fnEl.firstChild) sp.appendChild(fnEl.firstChild);
                                fnEl.replaceWith(sp);
                                replacedAny = true;
                            }
                        });

                        // Also update any existing nested spans inside the highlighted selection so inner spans never override the chosen font
                        const curRange = sel.rangeCount ? sel.getRangeAt(0) : range;
                        ed.querySelectorAll('[data-pm-font], span[style*="font-family"]').forEach(sp => {
                            if (!sp.closest('[data-pm-sig], .pm-fwd-history') && curRange.intersectsNode(sp)) {
                                sp.setAttribute('data-pm-font', chosen.id);
                                sp.style.fontFamily = chosen.stack;
                                replacedAny = true;
                            }
                        });

                        if (!replacedAny && !curRange.collapsed) {
                            const sp = document.createElement('span');
                            sp.setAttribute('data-pm-font', chosen.id);
                            sp.style.fontFamily = chosen.stack;
                            sp.appendChild(curRange.extractContents());
                            curRange.insertNode(sp);
                            const newR = document.createRange();
                            newR.selectNodeContents(sp);
                            sel.removeAllRanges();
                            sel.addRange(newR);
                        }
                    } else {
                        // Collapsed cursor: insert a live typing span styled with the chosen typeface so typed words use it immediately
                        const sp = document.createElement('span');
                        sp.setAttribute('data-pm-font', chosen.id);
                        sp.style.fontFamily = chosen.stack;
                        sp.appendChild(document.createTextNode('\u200B'));
                        range.insertNode(sp);
                        const caret = document.createRange();
                        caret.setStart(sp.firstChild, 1);
                        caret.collapse(true);
                        sel.removeAllRanges();
                        sel.addRange(caret);
                    }
                }

                ed.focus({ preventScroll: true });
                this.saveEditorSelection(editorId);
                this.syncEditorContentBuffer(editorId);
                this.syncActiveComposeSessionFromDOM();
            },

            syncEditorFontReadout(editorId) {
                const lblEl = document.getElementById(`${editorId}FontLabel`);
                if (!lblEl) return;
                const range = this.savedRanges?.[editorId];
                const ed = document.getElementById(editorId);
                if (!range || !ed || !ed.contains(range.commonAncestorContainer)) return;
                let cur = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
                if (cur?.closest?.('[data-pm-sig], .pm-fwd-history')) return;

                const fonts = this.getEditorFontCatalog();
                let detected = null;
                while (cur && cur !== ed) {
                    const attrId = cur.getAttribute?.('data-pm-font');
                    if (attrId) {
                        detected = fonts.find(f => f.id === attrId) || null;
                        if (detected) break;
                    }
                    const inlineFam = (cur.style?.fontFamily || '').toLowerCase();
                    if (inlineFam) {
                        detected = fonts.find(f => inlineFam.includes(f.label.toLowerCase().split(' ')[0])) || null;
                        if (detected) break;
                    }
                    cur = cur.parentElement;
                }
                const resolved = detected || fonts[0];
                if (!this.editorActiveFontFamily) this.editorActiveFontFamily = {};
                this.editorActiveFontFamily[editorId] = resolved.id;
                lblEl.textContent = resolved.label;
            },

            bindRecipientClickConvenience() {
                if (this._recipConvenienceBound) return;
                this._recipConvenienceBound = true;

                const syncBoxHint = (box) => {
                    if (!box) return;
                    const inp = box.querySelector('input.pm-recip-input');
                    if (!inp) return;
                    if (!inp.dataset.origPlaceholder) {
                        inp.dataset.origPlaceholder = inp.getAttribute('placeholder') || 'Add recipient...';
                    }
                    const hasChips = (this.recipChips?.[inp.id]?.length || 0) > 0 || Boolean(box.querySelector('.pm-recip-chip')) || (box.querySelector(`#${inp.id}Chips`)?.children?.length || 0) > 0;
                    inp.setAttribute('placeholder', hasChips ? 'Add another...' : inp.dataset.origPlaceholder);
                };

                document.querySelectorAll('.pm-recip-box').forEach(syncBoxHint);

                // Make clicking ANYWHERE in a recipient box or its label/row immediately focus the input to add another recipient
                document.addEventListener('mousedown', (ev) => {
                    if (ev.button !== 0) return;
                    if (ev.target.closest('button, a, select, .pm-recip-chip')) return;
                    let box = ev.target.closest('.pm-recip-box');
                    if (!box) {
                        const row = ev.target.closest('#compCcRow, #compBccRow, #inlineFwdCcRow, #inlineFwdBccRow') ||
                            (ev.target.closest('#composeModal .divide-y > div, #inlineFwdFields > div, #snippetFormSection .space-y-2 > div'));
                        if (row) box = row.querySelector('.pm-recip-box');
                    }
                    if (!box) return;
                    const inp = box.querySelector('input.pm-recip-input');
                    if (!inp) return;

                    box.classList.remove('pm-recip-locked');
                    box.classList.add('pm-recip-editing');
                    syncBoxHint(box);

                    if (ev.target !== inp) {
                        requestAnimationFrame(() => {
                            try { this.activateRecipientField?.(inp.id); } catch (_) {}
                            inp.focus({ preventScroll: true });
                            const len = (inp.value || '').length;
                            try { inp.setSelectionRange(len, len); } catch (_) {}
                        });
                    }
                }, true);

                // Keep placeholder hints fresh whenever chips change
                document.addEventListener('focusin', (ev) => {
                    const box = ev.target?.closest?.('.pm-recip-box');
                    if (box) {
                        box.classList.remove('pm-recip-locked');
                        box.classList.add('pm-recip-editing');
                        syncBoxHint(box);
                    }
                });
                document.addEventListener('focusout', (ev) => {
                    const box = ev.target?.closest?.('.pm-recip-box');
                    if (box) setTimeout(() => syncBoxHint(box), 60);
                });
            },

            toggleTableCreatorMenu(editorId = 'composeEditor', btnEl = null) {
                const pop = document.getElementById('editorTablePopover');
                if (!pop) return;
                const wasHidden = pop.classList.contains('hidden');
                this.closeAllPopovers();
                if (!wasHidden) return;
                this.tableTargetEditorId = editorId;
                this._floatingMenuOpenedAt = Date.now();

                const range = this.savedRanges?.[editorId];
                const anc = range ? (range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement) : null;
                const activeTbl = anc?.closest?.('table');
                const inEditableTable = Boolean(activeTbl && !activeTbl.closest('[data-pm-sig], .pm-fwd-history'));

                let gridCells = '';
                for (let r = 1; r <= 7; r++) {
                    for (let c = 1; c <= 7; c++) {
                        gridCells += `<button type="button" data-tr="${r}" data-tc="${c}" onmouseenter="app.previewTableGridSize(${r},${c})" onclick="app.insertEditorTable(${r},${c})" class="pm-tbl-pick-cell w-5 h-5 rounded border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 transition-colors"></button>`;
                    }
                }

                pop.innerHTML = `
                    <div class="flex items-center justify-between">
                        <span class="font-bold text-slate-800 dark:text-white">Insert Table</span>
                        <span id="tblGridSizeReadout" class="text-[11px] font-semibold text-brand-600 dark:text-emerald-400">3 × 3 Table</span>
                    </div>
                    <div id="tblHoverGrid" class="grid grid-cols-7 gap-1 justify-items-center py-1">${gridCells}</div>
                    <div class="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                        <div class="flex items-center gap-1.5">
                            <input id="tblCustomRows" type="number" min="1" max="30" value="3" class="w-14 px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-center font-semibold" title="Rows">
                            <span class="text-slate-400">×</span>
                            <input id="tblCustomCols" type="number" min="1" max="15" value="3" class="w-14 px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-center font-semibold" title="Columns">
                            <label class="inline-flex items-center gap-1 text-[11px] ml-auto cursor-pointer"><input id="tblHeaderCb" type="checkbox" checked><span>Header</span></label>
                        </div>
                        <button type="button" onclick="app.insertCustomEditorTable()" class="w-full py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-semibold">Insert Custom Table</button>
                    </div>
                    ${inEditableTable ? `
                    <div class="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                        <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Modify Selected Table</div>
                        <div class="grid grid-cols-2 gap-1">
                            <button type="button" onclick="app.modifyCurrentEditorTable('rowAbove')" class="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-brand-50 font-medium text-[11px]">+ Row Above</button>
                            <button type="button" onclick="app.modifyCurrentEditorTable('rowBelow')" class="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-brand-50 font-medium text-[11px]">+ Row Below</button>
                            <button type="button" onclick="app.modifyCurrentEditorTable('colLeft')" class="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-brand-50 font-medium text-[11px]">+ Col Left</button>
                            <button type="button" onclick="app.modifyCurrentEditorTable('colRight')" class="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-brand-50 font-medium text-[11px]">+ Col Right</button>
                            <button type="button" onclick="app.modifyCurrentEditorTable('delRow')" class="px-2 py-1 rounded-lg bg-rose-50 dark:bg-rose-500/15 text-rose-600 font-medium text-[11px]">Delete Row</button>
                            <button type="button" onclick="app.modifyCurrentEditorTable('delCol')" class="px-2 py-1 rounded-lg bg-rose-50 dark:bg-rose-500/15 text-rose-600 font-medium text-[11px]">Delete Col</button>
                        </div>
                        <button type="button" onclick="app.modifyCurrentEditorTable('delTable')" class="w-full py-1 rounded-lg bg-rose-600 text-white font-semibold text-[11px]">Remove Entire Table</button>
                    </div>` : ''}
                `;
                this.previewTableGridSize(3, 3);
                this.positionFloatingPopover(pop, btnEl, false, 310);
            },

            previewTableGridSize(rows, cols) {
                const lbl = document.getElementById('tblGridSizeReadout');
                if (lbl) lbl.textContent = `${rows} × ${cols} Table`;
                document.querySelectorAll('#tblHoverGrid .pm-tbl-pick-cell').forEach(cell => {
                    const r = Number(cell.dataset.tr);
                    const c = Number(cell.dataset.tc);
                    cell.classList.toggle('pm-tbl-cell-active', r <= rows && c <= cols);
                });
            },

            insertCustomEditorTable() {
                const r = Math.max(1, Math.min(30, Number(document.getElementById('tblCustomRows')?.value || 3)));
                const c = Math.max(1, Math.min(15, Number(document.getElementById('tblCustomCols')?.value || 3)));
                const withHeader = Boolean(document.getElementById('tblHeaderCb')?.checked);
                this.insertEditorTable(r, c, withHeader);
            },

            insertEditorTable(rows = 3, cols = 3, withHeader = true) {
                const editorId = this.tableTargetEditorId || 'composeEditor';
                const ed = document.getElementById(editorId);
                if (!ed) return;
                const hdrCb = document.getElementById('tblHeaderCb');
                const useHeader = hdrCb ? Boolean(hdrCb.checked) : withHeader;
                this.closeAllPopovers();

                let trs = '';
                for (let r = 0; r < rows; r++) {
                    const isHdr = useHeader && r === 0;
                    let cells = '';
                    for (let c = 0; c < cols; c++) {
                        if (isHdr) {
                            cells += `<th style="border:1px solid #64748b;padding:7px 10px;background-color:#f1f5f9;font-weight:700;text-align:left;vertical-align:top;">Column ${c + 1}</th>`;
                        } else {
                            cells += `<td style="border:1px solid #64748b;padding:7px 10px;vertical-align:top;"><br></td>`;
                        }
                    }
                    trs += `<tr>${cells}</tr>`;
                }
                const tblHtml = `<table data-pm-grid="1" border="1" cellpadding="6" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:100%;margin:10px 0;border:1px solid #64748b;font-size:13.5px;"><tbody>${trs}</tbody></table><p><br></p>`;

                let range = this.restoreEditorSelection(editorId);
                const anc = range ? (range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement) : null;
                if (!range || !ed.contains(range.commonAncestorContainer) || anc?.closest?.('[data-pm-sig], .pm-fwd-history')) {
                    range = this.ensureEditableBodyRange(ed);
                }
                const sel = window.getSelection();
                if (range && sel) {
                    sel.removeAllRanges();
                    sel.addRange(range);
                    document.execCommand('insertHTML', false, tblHtml);
                } else {
                    const sig = ed.querySelector('[data-pm-sig], .pm-fwd-history');
                    if (sig) sig.insertAdjacentHTML('beforebegin', tblHtml);
                    else ed.insertAdjacentHTML('beforeend', tblHtml);
                }
                this.syncEditorContentBuffer(editorId);
                this.syncActiveComposeSessionFromDOM();
                ed.focus();
            },

            modifyCurrentEditorTable(action) {
                const editorId = this.tableTargetEditorId || 'composeEditor';
                const range = this.savedRanges?.[editorId];
                const anc = range ? (range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement) : null;
                const cell = anc?.closest?.('td, th');
                const tbl = cell?.closest?.('table');
                this.closeAllPopovers();
                if (!cell || !tbl) return;

                const row = cell.parentElement;
                const colIdx = [...row.children].indexOf(cell);
                if (action === 'delTable') {
                    tbl.remove();
                } else if (action === 'rowAbove' || action === 'rowBelow') {
                    const newTr = document.createElement('tr');
                    [...row.children].forEach(() => {
                        const td = document.createElement('td');
                        td.setAttribute('style', 'border:1px solid #64748b;padding:7px 10px;vertical-align:top;');
                        td.innerHTML = '<br>';
                        newTr.appendChild(td);
                    });
                    row.insertAdjacentElement(action === 'rowAbove' ? 'beforebegin' : 'afterend', newTr);
                } else if (action === 'colLeft' || action === 'colRight') {
                    tbl.querySelectorAll('tr').forEach(tr => {
                        const ref = tr.children[colIdx] || tr.lastElementChild;
                        if (!ref) return;
                        const isTh = ref.tagName === 'TH';
                        const el = document.createElement(isTh ? 'th' : 'td');
                        el.setAttribute('style', isTh
                            ? 'border:1px solid #64748b;padding:7px 10px;background-color:#f1f5f9;font-weight:700;text-align:left;vertical-align:top;'
                            : 'border:1px solid #64748b;padding:7px 10px;vertical-align:top;');
                        el.innerHTML = isTh ? 'Header' : '<br>';
                        ref.insertAdjacentElement(action === 'colLeft' ? 'beforebegin' : 'afterend', el);
                    });
                } else if (action === 'delRow') {
                    if (tbl.querySelectorAll('tr').length <= 1) tbl.remove();
                    else row.remove();
                } else if (action === 'delCol') {
                    if (row.children.length <= 1) tbl.remove();
                    else tbl.querySelectorAll('tr').forEach(tr => tr.children[colIdx]?.remove());
                }
                this.syncEditorContentBuffer(editorId);
                this.syncActiveComposeSessionFromDOM();
            },

            clearSelectedImage() {
                document.querySelectorAll('.pm-selected-img').forEach(el => el.classList.remove('pm-selected-img'));
                this.selectedImg = null;
                document.getElementById('editorImgResizeOverlay')?.classList.add('hidden');
            },

            hideMediaBubble() {
                document.getElementById('editorMediaBubble')?.classList.add('hidden');
                document.getElementById('editorImgResizeOverlay')?.classList.add('hidden');
            },

            bindResizableMoveableImages() {
                if (this._imgStudioBound) return;
                this._imgStudioBound = true;

                const snEd = document.getElementById('snippetEditor');
                if (snEd && !snEd._pmSelBound) {
                    snEd._pmSelBound = true;
                    ['keyup', 'mouseup', 'focus'].forEach(evt => {
                        snEd.addEventListener(evt, () => this.saveEditorSelection('snippetEditor'));
                    });
                }

                ['composeEditor', 'inlineReplyEditor', 'sigEditor', 'snippetEditor'].forEach(eid => {
                    const ed = document.getElementById(eid);
                    if (!ed) return;
                    ed.addEventListener('dragstart', (ev) => {
                        if (ev.target?.tagName === 'IMG') ev.preventDefault();
                    });
                    ed.addEventListener('click', (ev) => {
                        const img = ev.target?.closest?.('img');
                        if (img && ed.contains(img)) {
                            this.selectEditorImage(img, eid);
                        }
                    });
                    ed.addEventListener('pointerdown', (ev) => {
                        const img = ev.target?.closest?.('img');
                        if (!img || !ed.contains(img) || ev.button !== 0) return;
                        this.selectEditorImage(img, eid);
                        this.startImageFreeMove(ev, img, true);
                    });
                    ed.addEventListener('scroll', () => this.syncImageResizeOverlay(), { passive: true });
                });

                document.addEventListener('load', (ev) => {
                    if (ev.target?.tagName === 'IMG' && ev.target === this.selectedImg) {
                        this.syncImageResizeOverlay();
                    }
                }, true);

                const bubble = document.getElementById('editorMediaBubble');
                if (bubble && typeof MutationObserver !== 'undefined') {
                    const mo = new MutationObserver(() => {
                        if (this._updatingMediaBubble) return;
                        if (this.selectedImg && !bubble.classList.contains('hidden') && !bubble.querySelector('[data-pm-v71-bubble]')) {
                            this.renderEnhancedMediaBubble();
                            this.syncImageResizeOverlay();
                        }
                    });
                    mo.observe(bubble, { childList: true });
                }

                ['composeScrollArea', 'readerScroll'].forEach(sid => {
                    document.getElementById(sid)?.addEventListener('scroll', () => this.syncImageResizeOverlay(), { passive: true });
                });
                window.addEventListener('resize', () => this.syncImageResizeOverlay());
            },

            getOrCreateImageLayoutBox(img, ed) {
                const unit = (img.parentElement?.tagName === 'A' && ed?.contains(img.parentElement)) ? img.parentElement : img;
                let box = unit.closest('[data-pm-img-slot="1"]');
                if (!box) {
                    const parent = unit.parentElement;
                    if (parent && parent !== ed && ['DIV', 'P'].includes(parent.tagName) && !(parent.textContent || '').replace(/\u00a0/g, '').trim() && parent.querySelectorAll('img').length === 1) {
                        box = parent;
                        box.setAttribute('data-pm-img-slot', '1');
                    } else {
                        box = document.createElement('div');
                        box.setAttribute('data-pm-img-slot', '1');
                        box.style.margin = '8px 0';
                        unit.insertAdjacentElement('beforebegin', box);
                        box.appendChild(unit);
                    }
                }
                return { unit, box };
            },

            selectEditorImage(img, editorId = 'composeEditor') {
                if (!img) return;
                document.querySelectorAll('.pm-selected-img').forEach(el => { if (el !== img) el.classList.remove('pm-selected-img'); });
                this.selectedImg = img;
                this.activeEditorId = editorId || img.closest('.rich-editor')?.id || 'composeEditor';
                img.classList.add('pm-selected-img');
                this.renderEnhancedMediaBubble();
                this.syncImageResizeOverlay();
            },

            renderEnhancedMediaBubble() {
                const img = this.selectedImg;
                const bubble = document.getElementById('editorMediaBubble');
                if (!img || !bubble || !img.isConnected) return;
                this._updatingMediaBubble = true;
                try {
                    const linkedA = img.closest('a');
                    const mode = img.dataset.pmPosMode || 'free';
                    const btnCls = (on) => `px-2 py-0.5 rounded-lg text-[11px] font-semibold transition-colors ${on ? 'bg-brand-600 text-white' : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200'}`;

                    bubble.innerHTML = `
                        <span data-pm-v71-bubble="1" class="contents">
                            <button type="button" onclick="app.setEditorImagePresetSize(200)" class="${btnCls(false)}">Small</button>
                            <button type="button" onclick="app.setEditorImagePresetSize(360)" class="${btnCls(false)}">Medium</button>
                            <button type="button" onclick="app.setEditorImagePresetSize(540)" class="${btnCls(false)}">Large</button>
                            <button type="button" onclick="app.setEditorImagePresetSize(0)" class="${btnCls(false)}">Original</button>
                            <span class="h-3.5 w-px bg-slate-200 dark:bg-slate-700 mx-0.5"></span>
                            <button type="button" onclick="app.setEditorImagePositionMode('left')" class="${btnCls(mode === 'left')}" title="Align Left">Left</button>
                            <button type="button" onclick="app.setEditorImagePositionMode('center')" class="${btnCls(mode === 'center')}" title="Align Center">Center</button>
                            <button type="button" onclick="app.setEditorImagePositionMode('right')" class="${btnCls(mode === 'right')}" title="Align Right">Right</button>
                            <button type="button" onclick="app.setEditorImagePositionMode('wrapLeft')" class="${btnCls(mode === 'wrapLeft')}" title="Wrap text around right side">Wrap L</button>
                            <button type="button" onclick="app.setEditorImagePositionMode('wrapRight')" class="${btnCls(mode === 'wrapRight')}" title="Wrap text around left side">Wrap R</button>
                            <span class="h-3.5 w-px bg-slate-200 dark:bg-slate-700 mx-0.5"></span>
                            <button type="button" onclick="app.openLinkModal('${esc(this.activeEditorId)}')" class="px-2 py-0.5 rounded-lg bg-indigo-50 dark:bg-indigo-500/20 text-brand-600 dark:text-emerald-300 font-semibold text-[11px] inline-flex items-center gap-1"><i class="ph-bold ph-link"></i><span>${linkedA ? 'Edit Link' : 'Link'}</span></button>
                            <button type="button" onclick="app.removeSelectedEditorImage()" class="p-1 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/15" title="Remove picture"><i class="ph-bold ph-trash"></i></button>
                        </span>
                    `;
                    bubble.classList.remove('hidden');
                } finally {
                    this._updatingMediaBubble = false;
                }
            },

            syncImageResizeOverlay() {
                const img = this.selectedImg;
                const ov = document.getElementById('editorImgResizeOverlay');
                const bubble = document.getElementById('editorMediaBubble');
                if (!img || !ov || !img.isConnected) {
                    ov?.classList.add('hidden');
                    return;
                }
                const ed = img.closest('.rich-editor');
                const scrollParent = img.closest('#composeScrollArea, #readerScroll') || ed;
                const r = img.getBoundingClientRect();
                if (r.width < 8 || r.height < 8) {
                    ov.classList.add('hidden');
                    return;
                }
                if (scrollParent) {
                    const sr = scrollParent.getBoundingClientRect();
                    if (r.bottom < sr.top + 8 || r.top > sr.bottom - 8) {
                        ov.classList.add('hidden');
                        bubble?.classList.add('hidden');
                        return;
                    }
                }
                ov.classList.remove('hidden');
                ov.style.left = `${Math.round(r.left)}px`;
                ov.style.top = `${Math.round(r.top)}px`;
                ov.style.width = `${Math.round(r.width)}px`;
                ov.style.height = `${Math.round(r.height)}px`;

                if (bubble && !bubble.classList.contains('hidden')) {
                    const bw = bubble.offsetWidth || 430;
                    const bh = bubble.offsetHeight || 38;
                    const left = Math.max(8, Math.min(r.left, window.innerWidth - bw - 8));
                    const top = (r.bottom + bh + 16 < window.innerHeight) ? (r.bottom + 10) : Math.max(8, r.top - bh - 34);
                    bubble.style.left = `${Math.round(left)}px`;
                    bubble.style.top = `${Math.round(top)}px`;
                }
            },

            setEditorImagePresetSize(pxWidth) {
                const img = this.selectedImg;
                if (!img) return;
                if (!pxWidth) {
                    img.style.width = '';
                    img.style.height = '';
                    img.removeAttribute('width');
                    img.removeAttribute('height');
                    delete img.dataset.pmCustomH;
                } else {
                    img.style.width = `${pxWidth}px`;
                    img.style.height = 'auto';
                    img.setAttribute('width', String(pxWidth));
                    img.removeAttribute('height');
                    delete img.dataset.pmCustomH;
                }
                this.syncImageResizeOverlay();
                this.syncEditorContentBuffer(this.activeEditorId);
                this.syncActiveComposeSessionFromDOM();
            },

            setEditorImagePositionMode(mode) {
                const img = this.selectedImg;
                if (!img) return;
                const ed = img.closest('.rich-editor');
                const unit = (img.parentElement?.tagName === 'A' && ed?.contains(img.parentElement)) ? img.parentElement : img;
                img.dataset.pmPosMode = mode;

                if (mode === 'wrapLeft' || mode === 'wrapRight') {
                    const slotBox = unit.closest('[data-pm-img-slot="1"]');
                    if (slotBox && slotBox.children.length === 1) {
                        slotBox.insertAdjacentElement('beforebegin', unit);
                        slotBox.remove();
                    }
                    unit.style.display = 'inline-block';
                    unit.style.float = mode === 'wrapLeft' ? 'left' : 'right';
                    unit.style.margin = mode === 'wrapLeft' ? '4px 16px 10px 0' : '4px 0 10px 16px';
                    img.setAttribute('align', mode === 'wrapLeft' ? 'left' : 'right');
                } else {
                    unit.style.float = 'none';
                    unit.style.margin = '0';
                    unit.style.display = 'inline-block';
                    img.removeAttribute('align');
                    const { box } = this.getOrCreateImageLayoutBox(img, ed);
                    box.style.paddingLeft = '0px';
                    box.style.boxSizing = 'border-box';
                    box.style.width = '100%';
                    box.style.textAlign = mode === 'center' ? 'center' : (mode === 'right' ? 'right' : 'left');
                }
                this.renderEnhancedMediaBubble();
                this.syncImageResizeOverlay();
                this.syncEditorContentBuffer(this.activeEditorId);
                this.syncActiveComposeSessionFromDOM();
            },

            removeSelectedEditorImage() {
                const img = this.selectedImg;
                if (!img) return;
                const edId = img.closest('.rich-editor')?.id || this.activeEditorId;
                const unit = (img.parentElement?.tagName === 'A' && img.parentElement.children.length === 1) ? img.parentElement : img;
                const slot = unit.closest('[data-pm-img-slot="1"]');
                if (slot && slot.querySelectorAll('img').length <= 1 && !(slot.textContent || '').trim()) slot.remove();
                else unit.remove();
                this.clearSelectedImage();
                this.hideMediaBubble();
                this.syncEditorContentBuffer(edId);
                this.syncActiveComposeSessionFromDOM();
            },

            startImageSideResize(ev, dir) {
                ev.preventDefault();
                ev.stopPropagation();
                const img = this.selectedImg;
                if (!img) return;
                const ed = img.closest('.rich-editor');
                const unit = (img.parentElement?.tagName === 'A' && ed?.contains(img.parentElement)) ? img.parentElement : img;
                const startRect = img.getBoundingClientRect();
                const edStyle = ed ? getComputedStyle(ed) : null;
                const padL = edStyle ? (parseFloat(edStyle.paddingLeft) || 0) : 0;
                const padR = edStyle ? (parseFloat(edStyle.paddingRight) || 0) : 0;
                const maxW = ed ? Math.max(100, ed.clientWidth - padL - padR) : 800;
                const startW = startRect.width;
                const startH = startRect.height;
                const aspect = startW / Math.max(1, startH);
                const startX = ev.clientX;
                const startY = ev.clientY;
                const edLeft = ed ? (ed.getBoundingClientRect().left + padL) : 0;
                const startLeftPx = ed ? Math.max(0, startRect.left - edLeft) : 0;
                const isCorner = dir.length === 2;
                const badge = document.getElementById('editorImgDimBadge');
                badge?.classList.remove('hidden');

                const onMove = (me) => {
                    const dx = me.clientX - startX;
                    const dy = me.clientY - startY;
                    let nextW = startW;
                    let nextH = startH;

                    if (dir.includes('e')) nextW = Math.max(36, Math.min(maxW, startW + dx));
                    if (dir.includes('w')) {
                        nextW = Math.max(36, Math.min(maxW, startW - dx));
                        if (ed && unit.style.float !== 'left' && unit.style.float !== 'right') {
                            const { box } = this.getOrCreateImageLayoutBox(img, ed);
                            const shiftedLeft = Math.max(0, Math.min(maxW - nextW, startLeftPx + (startW - nextW)));
                            const pct = ((shiftedLeft / maxW) * 100).toFixed(2);
                            box.style.width = '100%';
                            box.style.boxSizing = 'border-box';
                            box.style.textAlign = 'left';
                            box.style.paddingLeft = shiftedLeft < 3 ? '0px' : `${pct}%`;
                        }
                    }
                    if (dir.includes('s')) nextH = Math.max(28, Math.min(1800, startH + dy));
                    if (dir.includes('n')) nextH = Math.max(28, Math.min(1800, startH - dy));

                    if (isCorner && !me.shiftKey) {
                        nextH = Math.max(28, Math.round(nextW / aspect));
                    }

                    const wInt = Math.round(nextW);
                    const hInt = Math.round(nextH);
                    img.style.width = `${wInt}px`;
                    img.setAttribute('width', String(wInt));

                    if (!isCorner && (dir === 'n' || dir === 's')) {
                        img.style.height = `${hInt}px`;
                        img.setAttribute('height', String(hInt));
                        img.dataset.pmCustomH = '1';
                    } else if (img.dataset.pmCustomH === '1' || (isCorner && me.shiftKey)) {
                        img.style.height = `${hInt}px`;
                        img.setAttribute('height', String(hInt));
                        img.dataset.pmCustomH = '1';
                    } else {
                        img.style.height = 'auto';
                        img.removeAttribute('height');
                    }

                    if (badge) badge.textContent = `${wInt} × ${Math.round(img.getBoundingClientRect().height)} px`;
                    this.syncImageResizeOverlay();
                };

                const onUp = () => {
                    window.removeEventListener('pointermove', onMove);
                    window.removeEventListener('pointerup', onUp);
                    badge?.classList.add('hidden');
                    this.syncImageResizeOverlay();
                    this.syncEditorContentBuffer(this.activeEditorId);
                    this.syncActiveComposeSessionFromDOM();
                };
                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', onUp);
            },

            startImageFreeMove(ev, directImg = null, requireThreshold = false) {
                const img = directImg || this.selectedImg;
                if (!img) return;
                const ed = img.closest('.rich-editor');
                if (!ed) return;
                if (!requireThreshold) {
                    ev.preventDefault();
                    ev.stopPropagation();
                }

                const startX = ev.clientX;
                const startY = ev.clientY;
                const initRect = img.getBoundingClientRect();
                const grabOffsetX = Math.max(0, Math.min(initRect.width, ev.clientX - initRect.left));
                const grabOffsetY = Math.max(0, Math.min(initRect.height, ev.clientY - initRect.top));
                let dragging = !requireThreshold;
                let ghost = null;

                const ensureGhost = () => {
                    if (ghost) return;
                    ghost = document.createElement('img');
                    ghost.src = img.src;
                    ghost.style.cssText = `position:fixed;left:${Math.round(initRect.left)}px;top:${Math.round(initRect.top)}px;z-index:120;width:${Math.round(initRect.width)}px;height:${Math.round(initRect.height)}px;opacity:0.82;pointer-events:none;border-radius:8px;outline:2px dashed #10b981;box-shadow:0 14px 30px rgba(15,23,42,0.3);`;
                    document.body.appendChild(ghost);
                    img.style.opacity = '0.28';
                    document.getElementById('editorImgResizeOverlay')?.classList.add('hidden');
                };
                if (dragging) ensureGhost();

                const onMove = (me) => {
                    if (!dragging) {
                        if (Math.hypot(me.clientX - startX, me.clientY - startY) < 6) return;
                        dragging = true;
                        ensureGhost();
                    }
                    me.preventDefault();
                    if (ghost) {
                        ghost.style.left = `${Math.round(me.clientX - grabOffsetX)}px`;
                        ghost.style.top = `${Math.round(me.clientY - grabOffsetY)}px`;
                    }
                    const scroller = ed.closest('#composeScrollArea, #readerScroll') || ed;
                    const sr = scroller.getBoundingClientRect();
                    if (me.clientY < sr.top + 36) scroller.scrollTop -= 12;
                    else if (me.clientY > sr.bottom - 36) scroller.scrollTop += 12;
                };

                const onUp = (ue) => {
                    window.removeEventListener('pointermove', onMove);
                    window.removeEventListener('pointerup', onUp);
                    if (ghost) ghost.remove();
                    img.style.opacity = '';
                    if (!dragging) return;

                    const edRect = ed.getBoundingClientRect();
                    const edStyle = getComputedStyle(ed);
                    const padL = parseFloat(edStyle.paddingLeft) || 16;
                    const padR = parseFloat(edStyle.paddingRight) || 16;
                    const contentW = Math.max(120, ed.clientWidth - padL - padR);
                    const imgW = Math.min(initRect.width, contentW);

                    const rawLeft = Math.round(ue.clientX - grabOffsetX - (edRect.left + padL));
                    const clampedLeft = Math.max(0, Math.min(rawLeft, Math.max(0, Math.round(contentW - imgW))));
                    const pctLeft = ((clampedLeft / contentW) * 100).toFixed(2);

                    const { unit, box } = this.getOrCreateImageLayoutBox(img, ed);
                    unit.style.float = 'none';
                    unit.style.margin = '0';
                    unit.style.display = 'inline-block';
                    img.style.float = 'none';
                    img.removeAttribute('align');
                    img.dataset.pmPosMode = 'free';

                    box.style.width = '100%';
                    box.style.boxSizing = 'border-box';
                    box.style.marginBottom = '8px';
                    if (clampedLeft <= 4) {
                        box.style.paddingLeft = '0px';
                        box.style.textAlign = 'left';
                    } else if (clampedLeft >= contentW - imgW - 4 && clampedLeft > 12) {
                        box.style.paddingLeft = '0px';
                        box.style.textAlign = 'right';
                    } else {
                        box.style.textAlign = 'left';
                        box.style.paddingLeft = `${pctLeft}%`;
                    }

                    if (Math.abs(ue.clientY - startY) >= 12) {
                        const sigBoundary = ed.querySelector('[data-pm-sig], .pm-fwd-history');
                        const bodyBlocks = [...ed.children].filter(ch =>
                            ch !== box &&
                            ch !== sigBoundary &&
                            !ch.hasAttribute('data-pm-sig') &&
                            !ch.classList.contains('pm-fwd-history')
                        );
                        const targetTopY = ue.clientY - grabOffsetY;
                        let placed = false;
                        for (const blk of bodyBlocks) {
                            const br = blk.getBoundingClientRect();
                            if (targetTopY < br.top + br.height * 0.5) {
                                blk.insertAdjacentElement('beforebegin', box);
                                box.style.marginTop = '8px';
                                placed = true;
                                break;
                            }
                        }
                        if (!placed) {
                            const lastBlk = bodyBlocks[bodyBlocks.length - 1];
                            const extraGap = lastBlk ? Math.round(targetTopY - lastBlk.getBoundingClientRect().bottom) : Math.round(targetTopY - edRect.top);
                            box.style.marginTop = extraGap > 12 ? `${Math.min(260, extraGap)}px` : '8px';
                            if (sigBoundary) sigBoundary.insertAdjacentElement('beforebegin', box);
                            else ed.appendChild(box);
                        }
                    }

                    this.selectEditorImage(img, ed.id);
                    this.syncEditorContentBuffer(ed.id);
                    this.syncActiveComposeSessionFromDOM();
                };

                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', onUp);
            },

            serializeEditorHtmlForDelivery(rawHtml) {
                if (!rawHtml) return '';
                try {
                    const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
                    doc.querySelectorAll('.pm-selected-img').forEach(el => el.classList.remove('pm-selected-img'));
                    doc.querySelectorAll('#editorImgResizeOverlay, [data-pm-paste-start], [data-pm-paste-end], [data-pm-paste-b]').forEach(el => el.remove());
                    let hasFloatedImg = false;
                    doc.querySelectorAll('img').forEach(img => {
                        img.style.opacity = '';
                        const w = parseFloat(img.style.width) || parseFloat(img.getAttribute('width') || '');
                        const h = parseFloat(img.style.height) || parseFloat(img.getAttribute('height') || '');
                        if (w > 0) {
                            img.setAttribute('width', String(Math.round(w)));
                            img.style.width = `${Math.round(w)}px`;
                        }
                        if (img.dataset.pmCustomH === '1' && h > 0) {
                            img.setAttribute('height', String(Math.round(h)));
                            img.style.height = `${Math.round(h)}px`;
                        }
                        if (!img.style.maxWidth) img.style.maxWidth = '100%';
                        const unit = img.parentElement?.tagName === 'A' ? img.parentElement : img;
                        if (unit.style.float === 'left' || unit.style.float === 'right') hasFloatedImg = true;
                    });
                    if (hasFloatedImg) {
                        const clearDiv = doc.createElement('div');
                        clearDiv.setAttribute('style', 'clear:both;');
                        const boundary = doc.querySelector('[data-pm-sig], .pm-fwd-history');
                        if (boundary) boundary.insertAdjacentElement('beforebegin', clearDiv);
                        else doc.body.appendChild(clearDiv);
                    }
                    return doc.body.innerHTML.replace(/\u200B/g, '').trim();
                } catch (_) {
                    return rawHtml;
                }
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

            sanitizeAttachmentForMime(att) {
                if (!att || !att.base64Data) return null;
                const rawMime = String(att.mimeType || 'application/octet-stream').split(';')[0].trim();
                const cleanName = String(att.name || 'attachment').replace(/[\r\n]+/g, ' ').trim() || 'attachment';
                return {
                    name: cleanName,
                    size: att.size || '',
                    mimeType: rawMime || 'application/octet-stream',
                    base64Data: att.base64Data
                };
            },

            async hydrateAttachmentsList(atts, fallbackEmail) {
                if (!Array.isArray(atts) || !atts.length) return [];
                const hydrated = await Promise.all(atts.map(async (a) => {
                    if (!a) return null;
                    try {
                        const full = await this.hydrateAttachmentBase64(a.sourceAccountEmail || fallbackEmail, a);
                        return this.sanitizeAttachmentForMime(full);
                    } catch (_) {
                        return this.sanitizeAttachmentForMime(a);
                    }
                }));
                return hydrated.filter(Boolean);
            },

            async saveComposeAsDraft() {
                const fromEmail = document.getElementById('compFrom').value;
                const acc = this.accounts.find(a => a.email === fromEmail) || this.accounts[0];
                if (!acc) return;
                const toVal = this.getRecipientFieldValue('compTo');
                const ccVal = this.getRecipientFieldValue('compCc');
                const bccVal = this.getRecipientFieldValue('compBcc');
                const subjVal = document.getElementById('compSubject').value.trim();
                const bodyHtmlVal = this.serializeEditorHtmlForDelivery(document.getElementById('composeEditor').innerHTML.trim());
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
                                ? {
                                    _attUid: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                                    messageId: a.messageId || '',
                                    attachmentId: a.attachmentId || '',
                                    sourceAccountEmail: t.accountEmail,
                                    name: fullA.name,
                                    size: fullA.size,
                                    mimeType: fullA.mimeType,
                                    base64Data: fullA.base64Data
                                }
                                : null;
                        } catch (_) { return null; }
                    }));
                    const removedNow = this.composeRemovedAttKeys instanceof Set ? this.composeRemovedAttKeys : new Set();
                    const validAtts = hydratedAtts.filter(a => a && !removedNow.has(`${a.messageId || ''}::${a.attachmentId || ''}::${a.name || ''}`));
                    const fullCleanBody = this.unwrapDraftBodyForEditor(fullMsg.bodyHtml);

                    const sess = this.composeSessions.find(s => s.id === openedSessId);
                    if (!sess) return;
                    sess.replyMeta = {
                        ...sess.replyMeta,
                        sourceThreadAccount: t.accountEmail,
                        draftId: finalDraftId,
                        draftMessageId: fullMsg.id || sess.replyMeta?.draftMessageId || null,
                        inReplyTo: fullMsg.inReplyToHeader || sess.replyMeta?.inReplyTo || '',
                        references: fullMsg.referencesHeader || sess.replyMeta?.references || ''
                    };
                    if (!sess._draftAttsLoaded) {
                        sess._draftAttsLoaded = true;
                        if (validAtts.length && !sess.attachments?.length) sess.attachments = validAtts;
                        if (this.activeComposeId === openedSessId && validAtts.length && !this.composeAtts.length) {
                            this.composeAtts = validAtts;
                            this.renderCompAtts();
                        }
                    }

                    if (this.activeComposeId === openedSessId) {
                        this.composeReplyMeta = { ...sess.replyMeta };
                        if (!t.fullLoaded || t.schemaV !== 2) {
                            const ed = document.getElementById('composeEditor');
                            if (ed && ed.innerHTML.trim() === initBodyHtml.trim()) {
                                ed.innerHTML = fullCleanBody;
                                sess.bodyHtml = fullCleanBody;
                            }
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

            commitPendingRecipientInput(fieldId) {
                const inp = document.getElementById(fieldId);
                if (!inp) return;
                const rawTyped = (inp.value || '').replace(/[,;]+$/g, '').trim();
                if (!rawTyped) return;
                const isSnippetField = fieldId === 'snTo' || fieldId === 'snCc' || fieldId === 'snBcc';
                const existing = isSnippetField
                    ? this.getSnippetRecipientFieldValue(fieldId)
                    : this.getRecipientFieldValue(fieldId);
                const parsedEmails = extractEmailsFromHeader(rawTyped).map(x => x.email).filter(Boolean);
                const tokenToAdd = parsedEmails.length ? parsedEmails.join(', ') : rawTyped;
                const combined = [existing, tokenToAdd].filter(Boolean).join(', ');
                inp.value = '';
                if (isSnippetField) this.setSnippetRecipientFieldValue(fieldId, combined);
                else this.setRecipientFieldValue(fieldId, combined);
            },

            setSnippetRecipientFieldValue(fieldId, rawVal = '') {
                const parsed = extractEmailsFromHeader(String(rawVal || ''));
                const seen = new Set();
                const chips = [];
                parsed.forEach(p => {
                    const em = (p.email || '').toLowerCase().trim();
                    if (!em || seen.has(em)) return;
                    seen.add(em);
                    const info = this.resolveContactDetails ? this.resolveContactDetails(em, p.name || '') : { name: p.name || em.split('@')[0], email: em };
                    chips.push({ name: info.name || em, email: em });
                });
                if (!this.recipChips) this.recipChips = {};
                this.recipChips[fieldId] = chips;
                try {
                    this.setRecipientFieldValue?.(fieldId, chips.map(c => c.email).join(', '));
                } catch (_) {}
                this.renderSnippetFieldChipsDOM(fieldId);
                const inp = document.getElementById(fieldId);
                if (inp) inp.value = '';
            },

            getSnippetRecipientFieldValue(fieldId) {
                const chips = Array.isArray(this.recipChips?.[fieldId]) ? this.recipChips[fieldId] : [];
                const chipEmails = chips.map(c => (typeof c === 'string' ? c : c?.email) || '').filter(Boolean);
                const inpVal = (document.getElementById(fieldId)?.value || '').replace(/[,;]+$/g, '').trim();
                const fromBase = (() => {
                    try { return this.getRecipientFieldValue?.(fieldId) || ''; } catch (_) { return ''; }
                })();
                const merged = [...new Set([
                    ...extractEmailsFromHeader(fromBase).map(x => x.email),
                    ...chipEmails,
                    ...extractEmailsFromHeader(inpVal).map(x => x.email)
                ].map(s => (s || '').toLowerCase().trim()).filter(Boolean))];
                return merged.join(', ');
            },

            removeSnippetFieldChip(fieldId, email) {
                const target = String(email || '').toLowerCase().trim();
                const cur = Array.isArray(this.recipChips?.[fieldId]) ? this.recipChips[fieldId] : [];
                const next = cur.filter(c => ((typeof c === 'string' ? c : c?.email) || '').toLowerCase().trim() !== target);
                this.setSnippetRecipientFieldValue(fieldId, next.map(c => typeof c === 'string' ? c : c.email).join(', '));
            },

            renderSnippetFieldChipsDOM(fieldId) {
                const wrap = document.getElementById(`${fieldId}Chips`);
                if (!wrap) return;
                const chips = Array.isArray(this.recipChips?.[fieldId]) ? this.recipChips[fieldId] : [];
                if (wrap.children.length === chips.length && chips.length > 0) return;
                wrap.innerHTML = chips.map(c => {
                    const em = (typeof c === 'string' ? c : c?.email) || '';
                    const nm = (typeof c === 'object' && c?.name && c.name.toLowerCase() !== em.toLowerCase()) ? c.name : em;
                    return `<span class="inline-flex items-center gap-1 mr-1 my-0.5 px-2 py-0.5 rounded-full bg-brand-50 dark:bg-slate-800 border border-brand-200 dark:border-slate-700 text-[11px] font-medium text-slate-800 dark:text-slate-100 max-w-full"><span class="truncate max-w-[180px]">${esc(nm)}</span><button type="button" onclick="event.stopPropagation();app.removeSnippetFieldChip('${esc(fieldId)}','${esc(em)}')" class="text-slate-400 hover:text-rose-500 inline-flex items-center"><i class="ph-bold ph-x text-[9px]"></i></button></span>`;
                }).join('');
            },

            bindSnippetRecipientAutocomplete() {
                if (this._snippetAcBound) return;
                this._snippetAcBound = true;
                const fieldIds = ['snTo', 'snCc', 'snBcc'];

                const closeSnAc = () => {
                    const dd = document.getElementById('acDropdown');
                    if (dd && fieldIds.includes(this._activeSnAcField)) {
                        dd.classList.add('hidden');
                        this._activeSnAcField = null;
                    }
                };

                const showSuggestionsFor = (inp) => {
                    const dd = document.getElementById('acDropdown');
                    if (!dd || !inp) return;
                    const rawQ = (inp.value || '').split(/[,;]/).pop().trim().toLowerCase();
                    if (!rawQ) {
                        closeSnAc();
                        return;
                    }

                    const existingSet = new Set(
                        extractEmailsFromHeader(this.getSnippetRecipientFieldValue(inp.id)).map(x => (x.email || '').toLowerCase())
                    );
                    const groups = (this.getScopedContactGroups?.() || []).filter(g => {
                        if (!g?.name) return false;
                        return g.name.toLowerCase().includes(rawQ);
                    }).map(g => {
                        const members = (this.meta.contacts || []).filter(c => c?.email && Array.isArray(c.groups) && c.groups.includes(g.id));
                        return { kind: 'group', id: g.id, name: g.name, count: members.length, emails: members.map(m => m.email) };
                    }).filter(g => g.count > 0);

                    let pool = this.getUnifiedContacts?.() || [];
                    if (!pool.length && this.threadCache?.size) {
                        this.threadCache.forEach(th => this.harvestContactsFromThread?.(th));
                        pool = this.getUnifiedContacts?.() || [];
                    }

                    const matchedContacts = pool
                        .filter(c => c?.email && !existingSet.has(c.email.toLowerCase()) && (
                            c.email.toLowerCase().includes(rawQ) || (c.name || '').toLowerCase().includes(rawQ)
                        ))
                        .slice(0, 8)
                        .map(c => ({
                            kind: 'contact',
                            name: c.name || c.email.split('@')[0],
                            email: c.email,
                            saved: Boolean(c.saved),
                            photoURL: c.photoURL || this.getPhotoForEmail?.(c.email) || ''
                        }));

                    const items = [...groups, ...matchedContacts];
                    if (!items.length) {
                        closeSnAc();
                        return;
                    }

                    this._activeSnAcField = inp.id;
                    this._snAcItems = items;
                    this._snAcIdx = 0;

                    const selectIdx = (idx) => {
                        const item = this._snAcItems?.[idx];
                        if (!item) return;
                        const currentEmails = this.getSnippetRecipientFieldValue(inp.id);
                        const addStr = item.kind === 'group' ? item.emails.join(', ') : item.email;
                        inp.value = '';
                        this.setSnippetRecipientFieldValue(inp.id, [currentEmails, addStr].filter(Boolean).join(', '));
                        closeSnAc();
                        inp.focus();
                    };

                    const paintDropdown = () => {
                        dd.innerHTML = this._snAcItems.map((it, idx) => {
                            const active = idx === this._snAcIdx;
                            const rowCls = active
                                ? 'bg-brand-50 dark:bg-slate-800 text-brand-700 dark:text-white'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-200';
                            if (it.kind === 'group') {
                                return `
                                    <button type="button" data-sn-ac-row="${idx}" class="w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors ${rowCls}">
                                        <span class="flex items-center gap-2.5 min-w-0">
                                            <span class="w-7 h-7 rounded-full bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 inline-flex items-center justify-center shrink-0"><i class="ph-bold ph-users-three text-xs"></i></span>
                                            <span class="min-w-0">
                                                <span class="block font-semibold truncate">${esc(it.name)}</span>
                                                <span class="block text-[10.5px] text-slate-400 truncate">${it.count} member${it.count === 1 ? '' : 's'}</span>
                                            </span>
                                        </span>
                                        <span class="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold shrink-0">Mail Group</span>
                                    </button>
                                `;
                            }
                            const av = renderAvatar(it.photoURL, it.name, it.email, PALETTE[it.email.charCodeAt(0) % PALETTE.length], 'w-7 h-7 text-[10px]', 'rounded-full');
                            return `
                                <button type="button" data-sn-ac-row="${idx}" class="w-full px-3 py-2 text-left flex items-center gap-2.5 transition-colors ${rowCls}">
                                    ${av}
                                    <div class="min-w-0 flex-1">
                                        <div class="flex items-center gap-1 font-semibold text-slate-900 dark:text-white truncate">
                                            <span class="truncate">${esc(it.name)}</span>
                                            ${it.saved ? '<i class="ph-fill ph-check-circle text-emerald-500 text-[11px] shrink-0"></i>' : ''}
                                        </div>
                                        <div class="text-[11px] text-slate-400 truncate">${esc(it.email)}</div>
                                    </div>
                                </button>
                            `;
                        }).join('');

                        dd.querySelectorAll('[data-sn-ac-row]').forEach(btn => {
                            btn.addEventListener('mouseenter', () => {
                                this._snAcIdx = Number(btn.dataset.snAcRow);
                            });
                            btn.addEventListener('mousedown', (ev) => {
                                ev.preventDefault();
                                ev.stopPropagation();
                                selectIdx(Number(btn.dataset.snAcRow));
                            });
                        });
                    };

                    this._snAcSelect = selectIdx;
                    this._snAcPaint = paintDropdown;
                    paintDropdown();

                    const box = document.getElementById(`${inp.id}Box`) || inp;
                    const rect = box.getBoundingClientRect();
                    const w = Math.max(260, Math.min(380, Math.round(rect.width)));
                    dd.style.width = `${w}px`;
                    dd.style.left = `${Math.max(10, Math.min(Math.round(rect.left), window.innerWidth - w - 10))}px`;
                    const spaceBelow = window.innerHeight - rect.bottom;
                    dd.style.top = spaceBelow < 210 && rect.top > 230
                        ? `${Math.max(10, Math.round(rect.top - Math.min(240, items.length * 46) - 6))}px`
                        : `${Math.round(rect.bottom + 4)}px`;
                    dd.classList.remove('hidden');
                };

                fieldIds.forEach(fid => {
                    const inp = document.getElementById(fid);
                    if (!inp || inp._pmSnAcWired) return;
                    inp._pmSnAcWired = true;

                    inp.addEventListener('input', () => showSuggestionsFor(inp));
                    inp.addEventListener('focus', () => {
                        this.renderSnippetFieldChipsDOM(fid);
                        if (inp.value.trim()) showSuggestionsFor(inp);
                    });
                    inp.addEventListener('keydown', (ev) => {
                        const dd = document.getElementById('acDropdown');
                        const isOpen = Boolean(dd && !dd.classList.contains('hidden') && this._activeSnAcField === fid);
                        if (isOpen && ev.key === 'ArrowDown') {
                            ev.preventDefault();
                            ev.stopPropagation();
                            this._snAcIdx = (this._snAcIdx + 1) % this._snAcItems.length;
                            this._snAcPaint?.();
                            return;
                        }
                        if (isOpen && ev.key === 'ArrowUp') {
                            ev.preventDefault();
                            ev.stopPropagation();
                            this._snAcIdx = (this._snAcIdx - 1 + this._snAcItems.length) % this._snAcItems.length;
                            this._snAcPaint?.();
                            return;
                        }
                        if (isOpen && (ev.key === 'Enter' || ev.key === 'Tab')) {
                            ev.preventDefault();
                            ev.stopPropagation();
                            this._snAcSelect?.(this._snAcIdx);
                            return;
                        }
                        if (isOpen && ev.key === 'Escape') {
                            ev.preventDefault();
                            ev.stopPropagation();
                            closeSnAc();
                            return;
                        }
                        if (ev.key === 'Enter' || ev.key === ',' || ev.key === ';') {
                            if (inp.value.trim()) {
                                ev.preventDefault();
                                ev.stopPropagation();
                                this.commitPendingRecipientInput(fid);
                                closeSnAc();
                            }
                            return;
                        }
                        if (ev.key === 'Backspace' && !inp.value) {
                            const chips = this.recipChips?.[fid] || [];
                            if (chips.length > 0) {
                                ev.preventDefault();
                                const last = chips[chips.length - 1];
                                this.removeSnippetFieldChip(fid, typeof last === 'string' ? last : last.email);
                            }
                        }
                    }, true);
                    inp.addEventListener('blur', () => {
                        setTimeout(() => {
                            if (document.activeElement !== inp) {
                                this.commitPendingRecipientInput(fid);
                                closeSnAc();
                            }
                        }, 160);
                    });
                });
            },

            isVisuallyEmptyEditorNode(nd) {
                if (!nd) return true;
                if (nd.nodeType === 3) return !nd.textContent.replace(/[\s\u00a0\u200B-\u200D\u2060\uFEFF]+/g, '');
                if (nd.nodeType !== 1) return true;
                if (nd.hasAttribute('data-pm-paste-b') || nd.hasAttribute('data-pm-paste-start') || nd.hasAttribute('data-pm-paste-end')) return true;
                if (nd.tagName === 'BR') return true;
                if (nd.matches?.('img, table, hr, svg, iframe, video, audio')) return false;
                if (nd.querySelector?.('img, table, hr, svg, iframe, video, audio')) return false;
                return !(nd.textContent || '').replace(/[\s\u00a0\u200B-\u200D\u2060\uFEFF]+/g, '');
            },

            parseCssColorLuminance(rawVal) {
                if (!rawVal) return null;
                const v = String(rawVal).trim().toLowerCase();
                if (!v || v === 'transparent' || v === 'inherit' || v === 'initial' || v === 'unset' || v === 'none') return null;
                let r = null, g = null, b = null, a = 1;
                const rgbM = v.match(/rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*[,/]\s*(\d*(?:\.\d+)?))?\s*\)/);
                if (rgbM) {
                    r = Number(rgbM[1]); g = Number(rgbM[2]); b = Number(rgbM[3]);
                    if (rgbM[4] !== undefined && rgbM[4] !== '') a = Number(rgbM[4]);
                } else if (/^#[0-9a-f]{3}$/i.test(v)) {
                    r = parseInt(v[1] + v[1], 16); g = parseInt(v[2] + v[2], 16); b = parseInt(v[3] + v[3], 16);
                } else if (/^#[0-9a-f]{6}$/i.test(v)) {
                    r = parseInt(v.slice(1, 3), 16); g = parseInt(v.slice(3, 5), 16); b = parseInt(v.slice(5, 7), 16);
                } else if (v === 'black') {
                    r = 0; g = 0; b = 0;
                } else if (v === 'white') {
                    r = 255; g = 255; b = 255;
                }
                if (r === null || a === 0) return null;
                return { r, g, b, a, lum: (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 };
            },

            sanitizePastedMailHtml(rawHtml, editorId = 'composeEditor') {
                if (!rawHtml) return '';
                try {
                    const cleanedSource = String(rawHtml)
                        .replace(/<!--[\s\S]*?-->/g, '')
                        .replace(/<\/?o:[a-z0-9_-]+[^>]*>/gi, '')
                        .replace(/<\/?w:[a-z0-9_-]+[^>]*>/gi, '')
                        .replace(/<xml[\s\S]*?<\/xml>/gi, '');

                    const doc = new DOMParser().parseFromString(cleanedSource, 'text/html');
                    doc.querySelectorAll(
                        'script, style, meta, link, title, head, base, iframe, object, embed, form, input, textarea, select, button, ' +
                        '.pm-fwd-ctrl, .pm-subject-float-tag, .quick-actions, #editorImgResizeOverlay, [data-row-cb], ' +
                        '[data-pm-paste-start], [data-pm-paste-end], [data-pm-paste-b]'
                    ).forEach(el => el.remove());

                    // Convert legacy <font> tags to clean <span> and normalize oversized <h1>-<h6> headings to bold paragraphs matching native size
                    doc.querySelectorAll('font').forEach(fn => {
                        const sp = doc.createElement('span');
                        const col = fn.getAttribute('color');
                        if (col) sp.style.color = col;
                        while (fn.firstChild) sp.appendChild(fn.firstChild);
                        fn.replaceWith(sp);
                    });
                    doc.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach(hd => {
                        const p = doc.createElement('p');
                        const st = doc.createElement('strong');
                        while (hd.firstChild) st.appendChild(hd.firstChild);
                        p.appendChild(st);
                        hd.replaceWith(p);
                    });

                    // Unwrap .gmail-html-body wrappers if user copied directly from PureMail's reading pane
                    doc.querySelectorAll('.gmail-html-body').forEach(gb => {
                        const parent = gb.parentElement;
                        if (!parent) return;
                        while (gb.firstChild) parent.insertBefore(gb.firstChild, gb);
                        gb.remove();
                    });

                    // Remove broken local file:// or cid: images that browsers cannot render on paste
                    doc.querySelectorAll('img').forEach(img => {
                        const src = (img.getAttribute('src') || '').trim();
                        if (!src || /^(?:file:|webkit-fake-url:|cid:|about:)/i.test(src)) {
                            img.remove();
                            return;
                        }
                        img.classList.remove('pm-selected-img');
                        img.style.maxWidth = '100%';
                        if (!img.dataset.pmCustomH) img.style.height = 'auto';
                    });

                    // Clean foreign font-family / font-size / line-height + dark-mode backgrounds & rigid widths so pasted text matches native compose font & size!
                    doc.body.querySelectorAll('*').forEach(el => {
                        el.removeAttribute('contenteditable');
                        el.removeAttribute('data-ck');
                        el.removeAttribute('face');
                        el.removeAttribute('size');
                        el.removeAttribute('data-pm-fontsize');
                        el.removeAttribute('data-pm-font');
                        if (el.className && typeof el.className === 'string') {
                            el.removeAttribute('class');
                        }
                        if (el.style) {
                            if (!['CODE', 'PRE', 'KBD'].includes(el.tagName)) {
                                // Preserve bold/italic/underline before clearing font shorthand & foreign font-family/font-size
                                const fw = el.style.fontWeight;
                                const fs = el.style.fontStyle;
                                el.style.removeProperty('font');
                                el.style.removeProperty('font-family');
                                el.style.removeProperty('font-size');
                                el.style.removeProperty('line-height');
                                el.style.removeProperty('letter-spacing');
                                if (fw && fw !== 'normal' && fw !== '400') el.style.fontWeight = fw;
                                if (fs && fs !== 'normal') el.style.fontStyle = fs;
                            }
                            if (el.style.position === 'fixed' || el.style.position === 'absolute') {
                                el.style.position = 'static';
                            }
                            if (el.style.whiteSpace === 'nowrap' && !['CODE', 'KBD'].includes(el.tagName)) {
                                el.style.whiteSpace = 'normal';
                            }
                            const wVal = (el.getAttribute('width') || el.style.width || '').trim();
                            if (wVal && !wVal.endsWith('%')) {
                                const px = parseFloat(wVal);
                                if (!isNaN(px) && px > 600 && el.tagName !== 'IMG') {
                                    el.removeAttribute('width');
                                    el.style.width = '100%';
                                    el.style.maxWidth = '100%';
                                }
                            }
                            const bgInfo = this.parseCssColorLuminance(el.style.backgroundColor || el.getAttribute('bgcolor'));
                            if (bgInfo && bgInfo.lum < 0.17) {
                                const txtLen = (el.textContent || '').trim().length;
                                const isSmallBadge = (el.tagName === 'SPAN' || el.tagName === 'A') && txtLen > 0 && txtLen <= 28 && parseFloat(el.style.borderRadius || '0') >= 4;
                                if (!isSmallBadge) {
                                    el.style.removeProperty('background-color');
                                    el.style.removeProperty('background');
                                    el.removeAttribute('bgcolor');
                                }
                            }
                        }
                    });

                    // Second pass: ensure near-white text copied from dark mode is converted to readable dark ink unless inside an intentional dark badge
                    const hasDarkBgAncestor = (node) => {
                        let cur = node;
                        while (cur && cur !== doc.body) {
                            if (cur.nodeType === 1) {
                                const bg = this.parseCssColorLuminance(cur.style?.backgroundColor || cur.getAttribute?.('bgcolor'));
                                if (bg && bg.a >= 0.45 && bg.lum < 0.35) return true;
                            }
                            cur = cur.parentElement;
                        }
                        return false;
                    };
                    doc.body.querySelectorAll('[style*="color"], font[color]').forEach(el => {
                        const cInfo = this.parseCssColorLuminance(el.style?.color || el.getAttribute('color'));
                        if (cInfo && cInfo.lum > 0.78 && !hasDarkBgAncestor(el)) {
                            el.style?.removeProperty('color');
                            el.removeAttribute('color');
                        }
                    });

                    // Normalize pasted tables so borders & column layouts stay crisp
                    doc.body.querySelectorAll('table').forEach(tbl => {
                        tbl.style.borderCollapse = 'collapse';
                        tbl.style.maxWidth = '100%';
                        if (tbl.getAttribute('role') !== 'presentation' && tbl.getAttribute('border') !== '0') {
                            tbl.setAttribute('data-pm-grid', '1');
                        }
                    });

                    // Unwrap redundant single outer DIV wrappers that only add top margin/padding/border from reader cards
                    while (
                        doc.body.children.length === 1 &&
                        doc.body.firstElementChild.tagName === 'DIV' &&
                        ![...doc.body.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) &&
                        doc.body.firstElementChild.children.length > 0 &&
                        !this.parseCssColorLuminance(doc.body.firstElementChild.style?.backgroundColor)
                    ) {
                        const onlyDiv = doc.body.firstElementChild;
                        while (onlyDiv.firstChild) doc.body.insertBefore(onlyDiv.firstChild, onlyDiv);
                        onlyDiv.remove();
                    }

                    // Recursively strip ALL leading & trailing blank lines/BRs/empty blocks so there is NEVER a 1-line space before pasted text
                    const trimLeadingBlanks = (rootEl) => {
                        while (rootEl.firstChild) {
                            const fc = rootEl.firstChild;
                            if (fc.nodeType === 3) {
                                if (!fc.textContent.replace(/[\s\u00a0\u200B-\u200D\u2060\uFEFF]+/g, '')) {
                                    fc.remove();
                                    continue;
                                }
                                fc.textContent = fc.textContent.replace(/^(?:[ \t]*\r?\n)+/, '');
                                if (!fc.textContent) { fc.remove(); continue; }
                                break;
                            }
                            if (fc.nodeType === 1) {
                                if (this.isVisuallyEmptyEditorNode(fc)) {
                                    fc.remove();
                                    continue;
                                }
                                if (!['TABLE', 'UL', 'OL', 'TR', 'IMG', 'HR'].includes(fc.tagName)) {
                                    trimLeadingBlanks(fc);
                                }
                                fc.style.marginTop = '0px';
                                fc.style.paddingTop = '0px';
                                if (fc.style.borderTopWidth && fc.tagName === 'DIV' && !fc.style.borderBottomWidth) {
                                    fc.style.borderTop = 'none';
                                }
                            }
                            break;
                        }
                    };
                    trimLeadingBlanks(doc.body);

                    while (doc.body.lastChild && this.isVisuallyEmptyEditorNode(doc.body.lastChild)) {
                        doc.body.lastChild.remove();
                    }

                    // If the user explicitly selected a custom Font Style or non-default Font Size in this editor's toolbar, match it seamlessly
                    const activeFontId = this.editorActiveFontFamily?.[editorId] || 'sans';
                    const activeSizePx = Number(this.editorActiveFontSize?.[editorId] || 14);
                    const chosenFont = activeFontId !== 'sans'
                        ? (this.getEditorFontCatalog?.() || []).find(f => f.id === activeFontId)
                        : null;
                    if ((chosenFont || activeSizePx !== 14) && doc.body.innerHTML.trim()) {
                        const wrap = doc.createElement('span');
                        if (chosenFont) {
                            wrap.setAttribute('data-pm-font', chosenFont.id);
                            wrap.style.fontFamily = chosenFont.stack;
                        }
                        if (activeSizePx !== 14) {
                            wrap.setAttribute('data-pm-fontsize', String(activeSizePx));
                            wrap.style.fontSize = `${activeSizePx}px`;
                        }
                        while (doc.body.firstChild) wrap.appendChild(doc.body.firstChild);
                        doc.body.appendChild(wrap);
                    }

                    return doc.body.innerHTML.trim();
                } catch (_) {
                    return '';
                }
            },

            buildPlainTextPasteHtml(rawPlain, asBlocks = true) {
                const norm = String(rawPlain || '')
                    .replace(/\r\n/g, '\n')
                    .replace(/\r/g, '\n')
                    .replace(/^(?:[ \t]*\n)+/, '')
                    .replace(/(?:\n[ \t]*)+$/, '');
                if (!norm) return '';
                if (!asBlocks || !norm.includes('\n')) {
                    return esc(norm).replace(/\n/g, '<br>');
                }
                const paras = norm.split(/\n{2,}/);
                return paras.map((p, idx) =>
                    `<p style="margin:${idx === 0 ? '0' : '0'} 0 6px 0;">${esc(p).replace(/\n/g, '<br>')}</p>`
                ).join('');
            },

            resolveSafePasteRange(ed, editorId) {
                const sel = window.getSelection();
                let range = null;
                if (sel && sel.rangeCount > 0 && ed.contains(sel.anchorNode)) {
                    range = sel.getRangeAt(0).cloneRange();
                } else {
                    const saved = this.restoreEditorSelection(editorId);
                    if (saved && ed.contains(saved.commonAncestorContainer)) {
                        range = saved.cloneRange();
                    }
                }
                if (!range) {
                    return this.ensureEditableBodyRange(ed);
                }
                const startEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
                if (startEl?.closest?.('[data-pm-sig]')) {
                    return this.ensureEditableBodyRange(ed);
                }
                if (range.startContainer === ed) {
                    const boundary = ed.querySelector('[data-pm-sig], .pm-fwd-history');
                    if (boundary) {
                        const bIdx = [...ed.childNodes].indexOf(boundary);
                        if (bIdx >= 0 && range.startOffset > bIdx) {
                            const safeR = document.createRange();
                            safeR.setStart(ed, bIdx);
                            safeR.collapse(true);
                            return safeR;
                        }
                    }
                }
                return range;
            },

            insertHtmlAtEditorRangeZeroGap(ed, range, htmlString, withBookends = true) {
                if (!ed || !htmlString) return null;
                ed.querySelectorAll('[data-pm-paste-b], [data-pm-paste-start], [data-pm-paste-end]').forEach(el => el.remove());

                const temp = document.createElement('div');
                temp.innerHTML = htmlString;
                if (!temp.childNodes.length) return null;

                const blockSelector = 'p, div, table, ul, ol, blockquote, pre, h1, h2, h3, h4, h5, h6, hr, section, article, header, footer';
                const hasBlockNodes = Boolean(temp.querySelector(blockSelector));

                if (!range.collapsed) {
                    range.deleteContents();
                }

                // Locate direct child of editor (if not inside a table cell / list item that should stay intact)
                const startEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
                const insideCellOrList = startEl && startEl !== ed ? startEl.closest('td, th, li') : null;
                const withinEditorCell = insideCellOrList && ed.contains(insideCellOrList) ? insideCellOrList : null;

                let topChild = range.startContainer === ed ? (ed.childNodes[range.startOffset] || null) : range.startContainer;
                while (topChild && topChild.parentNode && topChild.parentNode !== ed) {
                    topChild = topChild.parentNode;
                }
                if (topChild && topChild.nodeType === 1 && (topChild.hasAttribute('data-pm-sig') || topChild.classList.contains('pm-fwd-history'))) {
                    topChild = null;
                }

                const startBookend = withBookends ? document.createElement('span') : null;
                const endBookend = withBookends ? document.createElement('span') : null;
                if (startBookend && endBookend) {
                    startBookend.setAttribute('data-pm-paste-b', 'start');
                    startBookend.setAttribute('hidden', '');
                    startBookend.style.display = 'none';
                    endBookend.setAttribute('data-pm-paste-b', 'end');
                    endBookend.setAttribute('hidden', '');
                    endBookend.style.display = 'none';
                }

                const frag = document.createDocumentFragment();
                if (startBookend) frag.appendChild(startBookend);
                let lastContentNode = null;
                while (temp.firstChild) {
                    lastContentNode = temp.firstChild;
                    frag.appendChild(lastContentNode);
                }
                if (endBookend) frag.appendChild(endBookend);

                if (withinEditorCell) {
                    if (this.isVisuallyEmptyEditorNode(withinEditorCell)) {
                        withinEditorCell.innerHTML = '';
                        withinEditorCell.appendChild(frag);
                    } else {
                        range.insertNode(frag);
                    }
                } else if (topChild && this.isVisuallyEmptyEditorNode(topChild)) {
                    // Target line is an empty <p><br></p> / <div><br></div> / <br>: replace or fill directly so ZERO leading blank line is left behind!
                    if (hasBlockNodes || topChild.nodeType !== 1 || topChild.tagName === 'BR') {
                        topChild.parentNode.insertBefore(frag, topChild);
                        topChild.remove();
                    } else {
                        topChild.innerHTML = '';
                        topChild.style.marginTop = '0px';
                        topChild.appendChild(frag);
                    }
                } else if (topChild && topChild.nodeType === 1 && hasBlockNodes) {
                    // Pasting block HTML (paragraphs/tables/divs) inside a non-empty <p> or <div>: split cleanly at cursor so blocks never nest illegally inside <p>!
                    const tailRange = document.createRange();
                    tailRange.setStart(range.startContainer, range.startOffset);
                    tailRange.setEnd(topChild, topChild.childNodes.length);
                    const tailFrag = tailRange.extractContents();

                    const tailWrap = document.createElement(topChild.tagName === 'P' ? 'p' : 'div');
                    tailWrap.appendChild(tailFrag);
                    const hasTail = !this.isVisuallyEmptyEditorNode(tailWrap);
                    const beforeIsEmpty = this.isVisuallyEmptyEditorNode(topChild);

                    if (beforeIsEmpty) {
                        // Cursor was at index 0 of a non-empty line: place pasted blocks BEFORE that line with zero blank line above!
                        topChild.parentNode.insertBefore(frag, topChild);
                        if (hasTail) {
                            topChild.innerHTML = tailWrap.innerHTML;
                        } else {
                            topChild.remove();
                        }
                    } else {
                        const refNext = topChild.nextSibling;
                        topChild.parentNode.insertBefore(frag, refNext);
                        if (hasTail) {
                            topChild.parentNode.insertBefore(tailWrap, refNext);
                        }
                    }
                } else if (range.startContainer === ed) {
                    const boundary = ed.querySelector('[data-pm-sig], .pm-fwd-history');
                    const refNode = ed.childNodes[range.startOffset] || boundary || null;
                    ed.insertBefore(frag, refNode);
                } else {
                    range.insertNode(frag);
                }

                // Ensure very first content block in editor has 0 top margin (never a leading gap)
                const firstRealChild = [...ed.children].find(ch => !ch.hasAttribute('data-pm-paste-b') && !ch.hasAttribute('data-pm-sig') && !ch.classList.contains('pm-fwd-history'));
                if (firstRealChild) {
                    firstRealChild.style.marginTop = '0px';
                }

                // Position caret right at the end of the pasted content
                ed.focus({ preventScroll: true });
                const sel = window.getSelection();
                if (sel) {
                    const caret = document.createRange();
                    if (endBookend && endBookend.isConnected) {
                        caret.setStartBefore(endBookend);
                    } else if (lastContentNode && lastContentNode.isConnected) {
                        if (lastContentNode.nodeType === 3) caret.setStart(lastContentNode, lastContentNode.textContent.length);
                        else caret.setStartAfter(lastContentNode);
                    } else {
                        caret.selectNodeContents(ed);
                    }
                    caret.collapse(true);
                    sel.removeAllRanges();
                    sel.addRange(caret);
                }
                return { startBookend, endBookend, lastContentNode };
            },

            showReliablePasteModePill(editorId, activeMode = 'clean') {
                const pill = document.getElementById('pasteModePill');
                const ed = document.getElementById(editorId);
                if (!pill || !ed) return;

                const cleanActive = activeMode !== 'plain';
                const btnBase = 'px-2 py-0.5 rounded-lg font-semibold transition-colors cursor-pointer';
                const activeCls = 'bg-emerald-600 text-white';
                const idleCls = 'bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white';

                pill.innerHTML = `
                    <span class="text-slate-400 font-medium pl-0.5">Paste:</span>
                    <button type="button" onclick="app.switchLastPasteFormat('clean')" class="${btnBase} ${cleanActive ? activeCls : idleCls}">Keep Clean Formatting</button>
                    <button type="button" onclick="app.switchLastPasteFormat('plain')" class="${btnBase} ${!cleanActive ? activeCls : idleCls}">Match Plain Text</button>
                    <button type="button" onclick="app.dismissReliablePastePill()" class="p-0.5 rounded hover:bg-slate-700 text-slate-400 hover:text-white" title="Dismiss"><i class="ph-bold ph-x text-[10px]"></i></button>
                `;
                pill.classList.remove('hidden');

                const endMark = ed.querySelector('[data-pm-paste-b="end"]');
                const anchorEl = endMark?.previousElementSibling || ed;
                const r = anchorEl.getBoundingClientRect();
                const edR = ed.getBoundingClientRect();
                const pw = pill.offsetWidth || 295;
                const ph = pill.offsetHeight || 34;
                const baseLeft = (r.width > 0 ? r.left : edR.left + 16);
                const baseBottom = (r.height > 0 ? Math.min(r.bottom, edR.bottom) : edR.top + 42);
                const left = Math.max(10, Math.min(Math.round(baseLeft), window.innerWidth - pw - 10));
                const top = (baseBottom + ph + 14 < window.innerHeight)
                    ? Math.round(baseBottom + 8)
                    : Math.max(10, Math.round((r.top || edR.top) - ph - 8));
                pill.style.left = `${left}px`;
                pill.style.top = `${top}px`;

                if (this._pastePillAutoHideTimer) clearTimeout(this._pastePillAutoHideTimer);
                this._pastePillAutoHideTimer = setTimeout(() => {
                    this.dismissReliablePastePill();
                }, 9000);
            },

            dismissReliablePastePill() {
                if (this._pastePillAutoHideTimer) {
                    clearTimeout(this._pastePillAutoHideTimer);
                    this._pastePillAutoHideTimer = null;
                }
                const ctx = this._lastPasteContext;
                if (ctx?.editorId) {
                    document.getElementById(ctx.editorId)?.querySelectorAll?.('[data-pm-paste-b]').forEach(el => el.remove());
                }
                this.hidePasteModePill();
            },

            switchLastPasteFormat(targetMode = 'plain') {
                const ctx = this._lastPasteContext;
                const ed = ctx?.editorId ? document.getElementById(ctx.editorId) : null;
                if (!ed) {
                    this.hidePasteModePill();
                    return;
                }
                const startMark = ed.querySelector('[data-pm-paste-b="start"]');
                const endMark = ed.querySelector('[data-pm-paste-b="end"]');
                if (!startMark || !endMark || !(startMark.compareDocumentPosition(endMark) & Node.DOCUMENT_POSITION_FOLLOWING)) {
                    this.dismissReliablePastePill();
                    return;
                }

                const between = document.createRange();
                between.setStartAfter(startMark);
                between.setEndBefore(endMark);
                between.deleteContents();

                const atTopLevel = startMark.parentElement === ed;
                const nextHtml = targetMode === 'plain'
                    ? this.buildPlainTextPasteHtml(ctx.plainText || '', atTopLevel)
                    : (ctx.cleanRichHtml || this.buildPlainTextPasteHtml(ctx.plainText || '', atTopLevel));

                const temp = document.createElement('div');
                temp.innerHTML = nextHtml;
                const frag = document.createDocumentFragment();
                let lastNode = null;
                while (temp.firstChild) {
                    lastNode = temp.firstChild;
                    frag.appendChild(lastNode);
                }
                endMark.parentNode.insertBefore(frag, endMark);

                const firstRealChild = [...ed.children].find(ch => !ch.hasAttribute('data-pm-paste-b') && !ch.hasAttribute('data-pm-sig') && !ch.classList.contains('pm-fwd-history'));
                if (firstRealChild) firstRealChild.style.marginTop = '0px';

                ed.focus({ preventScroll: true });
                const sel = window.getSelection();
                if (sel) {
                    const caret = document.createRange();
                    caret.setStartBefore(endMark);
                    caret.collapse(true);
                    sel.removeAllRanges();
                    sel.addRange(caret);
                }

                ctx.mode = targetMode;
                this.saveEditorSelection(ctx.editorId);
                this.syncEditorContentBuffer(ctx.editorId);
                this.syncActiveComposeSessionFromDOM();
                if (targetMode === 'plain') {
                    this.dismissReliablePastePill();
                } else {
                    this.showReliablePasteModePill(ctx.editorId, 'clean');
                }
            },

            async pasteAsPlainTextBtn(editorId) {
                const ed = document.getElementById(editorId);
                if (!ed) return;
                try {
                    const clipText = await navigator.clipboard.readText();
                    if (!clipText) {
                        this.toast('Clipboard has no plain text to paste');
                        return;
                    }
                    const range = this.resolveSafePasteRange(ed, editorId);
                    const startEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
                    const inNonEmptyInline = startEl && startEl !== ed && !this.isVisuallyEmptyEditorNode(startEl);
                    const html = this.buildPlainTextPasteHtml(clipText, !inNonEmptyInline);
                    this.insertHtmlAtEditorRangeZeroGap(ed, range, html, false);
                    this.hidePasteModePill();
                    this.saveEditorSelection(editorId);
                    this.syncEditorContentBuffer(editorId);
                    this.syncActiveComposeSessionFromDOM();
                } catch (_) {
                    this.toast('Press Ctrl+Shift+V inside the editor to paste plain text');
                }
            },

            bindReliableEditorPaste() {
                if (this._reliableEditorPasteBound) return;
                this._reliableEditorPasteBound = true;

                document.addEventListener('keydown', (ev) => {
                    if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && ev.key.toLowerCase() === 'v') {
                        this._shiftPlainPasteUntil = Date.now() + 600;
                    }
                }, true);

                ['composeEditor', 'inlineReplyEditor', 'sigEditor', 'snippetEditor'].forEach(eid => {
                    const ed = document.getElementById(eid);
                    if (!ed) return;

                    ed.addEventListener('input', () => {
                        // If user cleared the entire editor, remove any lingering hidden paste bookends so placeholder shows cleanly
                        const hasRealContent = [...ed.childNodes].some(nd =>
                            !(nd.nodeType === 1 && nd.hasAttribute('data-pm-paste-b')) &&
                            !this.isVisuallyEmptyEditorNode(nd)
                        );
                        if (!hasRealContent) {
                            ed.querySelectorAll('[data-pm-paste-b]').forEach(el => el.remove());
                        }
                    });

                    ed.addEventListener('paste', async (ev) => {
                        const cd = ev.clipboardData;
                        if (!cd) return;

                        const rawHtml = cd.getData('text/html') || '';
                        const rawPlain = cd.getData('text/plain') || '';
                        const imgItem = [...(cd.items || [])].find(it => it.kind === 'file' && /^image\//i.test(it.type));

                        // 1. Direct screenshot / copied local image paste (including Word/OS image clipboard with unusable file:// HTML)
                        const htmlHasUsableContent = rawHtml && (
                            extractPlainVisibleTextFromHtml(rawHtml).replace(/[\s\u00a0]+/g, '').length > 0 ||
                            /src=["'](?:https?:|data:image\/)/i.test(rawHtml)
                        );
                        if (imgItem && !rawPlain.trim() && !htmlHasUsableContent) {
                            ev.preventDefault();
                            ev.stopImmediatePropagation();
                            const file = imgItem.getAsFile();
                            if (file) {
                                try {
                                    const dataUrl = await compressImg(file, 540);
                                    this.insertImageElementAtCursor(eid, dataUrl);
                                    requestAnimationFrame(() => {
                                        const img = ed.querySelector('img.pm-selected-img, img:last-of-type');
                                        if (img) this.selectEditorImage(img, eid);
                                    });
                                    this.syncEditorContentBuffer(eid);
                                    this.syncActiveComposeSessionFromDOM();
                                } catch (_) {
                                    this.toast('Could not paste clipboard image');
                                }
                            }
                            return;
                        }

                        if (!rawHtml && !rawPlain) return;

                        // Authoritatively own the paste in capture phase so legacy execCommand('insertHTML') never splits <p><br></p> into a leading blank line!
                        ev.preventDefault();
                        ev.stopImmediatePropagation();

                        const forcePlain = Date.now() < (this._shiftPlainPasteUntil || 0);
                        this._shiftPlainPasteUntil = 0;

                        const range = this.resolveSafePasteRange(ed, eid);
                        const startEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
                        let topChild = range.startContainer === ed ? (ed.childNodes[range.startOffset] || null) : range.startContainer;
                        while (topChild && topChild.parentNode && topChild.parentNode !== ed) topChild = topChild.parentNode;
                        if (topChild && topChild.nodeType === 1 && (topChild.hasAttribute('data-pm-sig') || topChild.classList.contains('pm-fwd-history'))) {
                            topChild = null;
                        }
                        const pastingIntoEmptyLine = !topChild || this.isVisuallyEmptyEditorNode(topChild) || (startEl && startEl !== ed && this.isVisuallyEmptyEditorNode(startEl));

                        const cleanRichHtml = (!forcePlain && rawHtml) ? this.sanitizePastedMailHtml(rawHtml, eid) : '';
                        const plainHtml = this.buildPlainTextPasteHtml(rawPlain || extractPlainVisibleTextFromHtml(rawHtml), pastingIntoEmptyLine || rawPlain.includes('\n'));
                        const htmlToInsert = cleanRichHtml || plainHtml;
                        if (!htmlToInsert) return;

                        const hasRichFormatting = Boolean(cleanRichHtml && rawHtml && /<(?:table|tr|td|th|a|strong|b|em|i|u|ul|ol|li|h[1-6]|blockquote|img|span|div|p)\b/i.test(cleanRichHtml));
                        this.insertHtmlAtEditorRangeZeroGap(ed, range, htmlToInsert, hasRichFormatting);

                        this._lastPasteContext = {
                            editorId: eid,
                            plainText: rawPlain || extractPlainVisibleTextFromHtml(cleanRichHtml),
                            cleanRichHtml,
                            mode: cleanRichHtml ? 'clean' : 'plain'
                        };

                        if (hasRichFormatting && (rawPlain || '').trim()) {
                            this.showReliablePasteModePill(eid, 'clean');
                        } else {
                            this.dismissReliablePastePill();
                        }

                        this.saveEditorSelection(eid);
                        this.syncEditorContentBuffer(eid);
                        this.syncActiveComposeSessionFromDOM();
                    }, true);
                });
            },

            buildComposePayload() {
                const fromEmail = document.getElementById('compFrom').value;
                const acc = this.accounts.find(a => a.email === fromEmail) || this.accounts[0];
                if (!acc) {
                    this.toast('No connected sender account found');
                    return null;
                }

                ['compTo', 'compCc', 'compBcc'].forEach(fid => this.commitPendingRecipientInput(fid));
                const to = this.getRecipientFieldValue('compTo');
                const cc = this.getRecipientFieldValue('compCc');
                const bcc = this.getRecipientFieldValue('compBcc');
                if (!to && !cc && !bcc) {
                    this.toast('Add at least one recipient in To, Cc, or Bcc');
                    return null;
                }

                const isForwardCompose = Boolean(this.composeFwdChain);
                const origAcc = this.composeReplyMeta?.sourceThreadAccount
                    || (this.composeReplyMeta?.compositeKey?.includes('::') ? this.composeReplyMeta.compositeKey.split('::')[0] : acc.email);
                const sameAccAsThread = !origAcc || origAcc.toLowerCase() === acc.email.toLowerCase();
                const currentSubj = document.getElementById('compSubject').value.trim() || '(No Subject)';
                const normCurrentBase = currentSubj.replace(/^(?:(?:re|fwd?)\s*:\s*)+/i, '').trim().toLowerCase();
                const origBase = String(this.composeReplyMeta?.originalBaseSubject || '').replace(/^(?:(?:re|fwd?)\s*:\s*)+/i, '').trim().toLowerCase();
                const keepForwardInOriginalThread = !isForwardCompose || !origBase || normCurrentBase === origBase;
                const attachToOrigThread = Boolean(sameAccAsThread && keepForwardInOriginalThread && this.composeReplyMeta?.threadId);

                return {
                    fromEmail: acc.email,
                    fromName: acc.displayName,
                    to: to || cc || bcc,
                    cc: to ? cc : '',
                    bcc: (!to && !cc) ? '' : bcc,
                    subject: currentSubj,
                    htmlBody: this.serializeEditorHtmlForDelivery(document.getElementById('composeEditor').innerHTML.trim()),
                    attachments: this.composeAtts.map(a => ({ ...a })),
                    threadId: attachToOrigThread ? this.composeReplyMeta.threadId : null,
                    sourceCompositeKey: this.composeReplyMeta?.compositeKey || (this.composeFwdChain?.threadKey || null),
                    draftId: sameAccAsThread ? (this.composeReplyMeta?.draftId || null) : null,
                    draftMessageId: sameAccAsThread ? (this.composeReplyMeta?.draftMessageId || null) : null,
                    compositeKey: sameAccAsThread ? (this.composeReplyMeta?.compositeKey || null) : null,
                    inReplyTo: attachToOrigThread ? (this.composeReplyMeta?.inReplyTo || '') : '',
                    references: attachToOrigThread ? (this.composeReplyMeta?.references || '') : '',
                    quotedReplyHtml: isForwardCompose ? '' : (this.composeReplyMeta?.quotedReplyHtml || '')
                };
            },

            async sendCompose() {
                const payload = this.buildComposePayload();
                if (!payload) return;
                this.closeCompose();
                try {
                    if (payload.attachments?.length) {
                        payload.attachments = await this.hydrateAttachmentsList(payload.attachments, payload.fromEmail);
                    }
                } catch (_) {
                    payload.attachments = (payload.attachments || []).map(a => this.sanitizeAttachmentForMime(a)).filter(Boolean);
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

            ensureOutgoingMimeMessageId(rawBase64Url, senderEmail = '') {
                try {
                    const stdB64 = String(rawBase64Url || '').replace(/-/g, '+').replace(/_/g, '/');
                    const pad = (4 - (stdB64.length % 4)) % 4;
                    const rfc822 = atob(stdB64 + '='.repeat(pad));
                    const sepIdx = rfc822.indexOf('\r\n\r\n');
                    if (sepIdx <= 0) return rawBase64Url;
                    const hdrBlock = rfc822.slice(0, sepIdx);
                    if (/^Message-ID:\s*</im.test(hdrBlock)) return rawBase64Url;
                    const domain = (String(senderEmail || '').split('@')[1] || 'puremail.local').trim();
                    const msgIdHdr = `Message-ID: <pm.${Date.now()}.${Math.random().toString(36).slice(2, 10)}@${domain}>`;
                    const updated = `${msgIdHdr}\r\n${rfc822}`;
                    return btoa(updated).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
                } catch (_) {
                    return rawBase64Url;
                }
            },

            async sendGmailMimePayload(email, rawBase64Url, threadId = null) {
                rawBase64Url = this.ensureOutgoingMimeMessageId(rawBase64Url, email);
                const sendViaMultipartUpload = async (useThreadId) => {
                    const acc = this.accounts.find(a => a.email === email);
                    if (!acc) throw new Error('Account missing');
                    const rfc822Text = (() => {
                        const stdB64 = String(rawBase64Url || '').replace(/-/g, '+').replace(/_/g, '/');
                        const pad = (4 - (stdB64.length % 4)) % 4;
                        return atob(stdB64 + '='.repeat(pad));
                    })();
                    const bytes = new Uint8Array(rfc822Text.length);
                    for (let i = 0; i < rfc822Text.length; i++) bytes[i] = rfc822Text.charCodeAt(i);

                    const boundary = 'pm_upload_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
                    const metaJson = JSON.stringify(useThreadId ? { threadId: useThreadId } : {});
                    const enc = new TextEncoder();
                    const headBytes = enc.encode(
                        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metaJson}\r\n--${boundary}\r\nContent-Type: message/rfc822\r\n\r\n`
                    );
                    const tailBytes = enc.encode(`\r\n--${boundary}--`);
                    const bodyBlob = new Blob([headBytes, bytes, tailBytes], { type: `multipart/related; boundary=${boundary}` });

                    const res = await fetch('https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart', {
                        method: 'POST',
                        headers: {
                            Authorization: `Bearer ${acc.accessToken}`,
                            'Content-Type': `multipart/related; boundary=${boundary}`
                        },
                        body: bodyBlob
                    });
                    const txt = await res.text();
                    if (!res.ok) throw new Error(txt || `Upload HTTP ${res.status}`);
                    return txt ? JSON.parse(txt) : {};
                };

                // Use Gmail 25MB multipart upload endpoint automatically whenever MIME exceeds 3.8MB base64url
                if (rawBase64Url.length > 3800000) {
                    try {
                        return await sendViaMultipartUpload(threadId);
                    } catch (err) {
                        if (threadId) return await sendViaMultipartUpload(null);
                        throw err;
                    }
                }

                const msgBody = threadId ? { raw: rawBase64Url, threadId } : { raw: rawBase64Url };
                try {
                    return await this.gmailReq(email, '/messages/send', {
                        method: 'POST',
                        timeoutMs: 60000,
                        body: JSON.stringify(msgBody)
                    });
                } catch (err) {
                    // Retry without threadId or via multipart upload if standard JSON endpoint rejected threadId or payload size
                    if (threadId) {
                        try {
                            return await this.gmailReq(email, '/messages/send', {
                                method: 'POST',
                                timeoutMs: 60000,
                                body: JSON.stringify({ raw: rawBase64Url })
                            });
                        } catch (_) {}
                    }
                    return await sendViaMultipartUpload(threadId).catch(async () => {
                        if (threadId) return await sendViaMultipartUpload(null);
                        throw err;
                    });
                }
            },

            async dispatchRawEmail(payload, optHandle = null, opts = {}) {
                try {
                    if (payload.attachments?.length) {
                        payload.attachments = await this.hydrateAttachmentsList(payload.attachments, payload.fromEmail);
                    }
                    const raw = buildMimeRaw(payload);

                    let resolvedDraftId = payload.draftId || null;
                    if (!resolvedDraftId && payload.draftMessageId) {
                        resolvedDraftId = await this.resolveGmailDraftId(payload.fromEmail, payload.draftMessageId, payload.threadId);
                    }

                    // Always transmit our freshly built MIME (so edited/removed attachments are 100% honored) and clean up any old Gmail draft afterward
                    const sentRes = await this.sendGmailMimePayload(payload.fromEmail, raw, payload.threadId || null);

                    if (resolvedDraftId) {
                        this.gmailReq(payload.fromEmail, `/drafts/${encodeURIComponent(resolvedDraftId)}`, { method: 'DELETE' }).catch(() => {});
                        this.invalidateDraftCaches(payload.fromEmail);
                        if (payload.compositeKey && this.currentFolder === 'drafts') {
                            this.purgeThreadLocally(payload.compositeKey);
                            this.renderAll();
                        }
                    }

                    const actualSentThreadId = sentRes?.threadId || payload.threadId || null;
                    if (payload.sourceCompositeKey && actualSentThreadId) {
                        const sentCk = `${payload.fromEmail}::${actualSentThreadId}`;
                        if (sentCk !== payload.sourceCompositeKey) {
                            this.meta.forwardedOrigins = this.meta.forwardedOrigins || {};
                            this.meta.forwardedOrigins[sentCk] = payload.sourceCompositeKey;
                            this.saveMeta(false);
                        }
                    }

                    if (optHandle) {
                        if (sentRes?.threadId && payload.threadId && sentRes.threadId !== payload.threadId) {
                            optHandle.rollback();
                        } else {
                            optHandle.markSent(sentRes?.id || null);
                        }
                    }

                    this.toast(`Sent from ${payload.fromEmail}`);
                    ['ALL', payload.fromEmail].forEach(sc => {
                        this.completedViews.delete(this.getViewCacheKey(sc, 'sent', 'ALL', ''));
                        this.completedViews.delete(this.getViewCacheKey(sc, 'allmail', 'ALL', ''));
                    });

                    if (sentRes?.threadId && payload.threadId && sentRes.threadId !== payload.threadId) {
                        this.fetchThreadSummary(payload.fromEmail, sentRes.threadId, 'full', true).then(newTh => {
                            if (newTh) {
                                this.replaceThreadEverywhere(newTh);
                                this.renderThreadList();
                            }
                        }).catch(() => {});
                    } else if (payload.threadId) {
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
