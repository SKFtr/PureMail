// PureMail v45 — Rich Editors, Universal Paste Listener, Image/Link Bubbles & Formatting
import { esc, normalizeHref, compressImg, convertTabSeparatedTextToTableHtml, convertPlainTextToEmailHtml, sanitizeSignatureClipboardHtml, inlineClipboardAndLegacyStyles, sanitizeLiveEditorDom } from './shared.js?v=54';

export const richEditorMethods = {
            // =====================================================================
            // RICH EDITORS: TEXT & PICTURE LINKING + MEDIA BUBBLE
            // =====================================================================
            bindRichEditors() {
                ['composeEditor', 'inlineReplyEditor', 'sigEditor'].forEach(editorId => {
                    const ed = document.getElementById(editorId);
                    if (!ed) return;
                    const trackSel = () => {
                        this.activeEditorId = editorId;
                        this.saveEditorSelection(editorId);
                        this.refreshEditorToolbarReadout(editorId);
                    };
                    ed.addEventListener('keyup', () => { trackSel(); this.inspectCaretForLinkBubble(editorId); });
                    ed.addEventListener('mouseup', trackSel);
                    ed.addEventListener('focus', () => { this.activeEditorId = editorId; this.refreshEditorToolbarReadout(editorId); });
                    ed.addEventListener('scroll', () => { this.hideMediaBubble(); this.hidePasteModePill(); });
                    ed.addEventListener('keydown', (ev) => {
                        if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && ev.key.toLowerCase() === 'v') {
                            this._forcePlainPasteUntil = Date.now() + 800;
                        } else if (!ev.ctrlKey && !ev.metaKey && !ev.altKey) {
                            this.hidePasteModePill();
                        }
                    });
                    ed.addEventListener('input', () => {
                        if (editorId === 'composeEditor') this.syncActiveComposeSessionFromDOM();
                        else if (editorId === 'sigEditor') this.syncSigStudioEditorBuffer(true);
                    });
                    ed.addEventListener('paste', async (e) => {
                        const cb = e.clipboardData || window.clipboardData;
                        if (!cb) return;
                        const forcePlain = Date.now() < (this._forcePlainPasteUntil || 0);
                        this._forcePlainPasteUntil = 0;

                        const clipHtml = cb.getData('text/html');
                        const clipPlain = cb.getData('text/plain');

                        const insertRichFragmentDirectly = (htmlStr) => {
                            const sel = window.getSelection();
                            if (sel && sel.rangeCount > 0 && ed.contains(sel.anchorNode)) {
                                const range = sel.getRangeAt(0);
                                range.deleteContents();
                                const tpl = document.createElement('template');
                                tpl.innerHTML = htmlStr;
                                const frag = tpl.content;
                                const lastInserted = frag.lastChild;
                                range.insertNode(frag);
                                if (lastInserted) {
                                    const afterRange = document.createRange();
                                    afterRange.setStartAfter(lastInserted);
                                    afterRange.collapse(true);
                                    sel.removeAllRanges();
                                    sel.addRange(afterRange);
                                }
                            } else {
                                document.execCommand('insertHTML', false, htmlStr);
                            }
                        };

                        if (!forcePlain && clipHtml && clipHtml.trim()) {
                            e.preventDefault();
                            const isSig = editorId === 'sigEditor';
                            const cleanRichHtml = isSig
                                ? sanitizeSignatureClipboardHtml(clipHtml, clipPlain)
                                : inlineClipboardAndLegacyStyles(clipHtml, clipPlain);
                            this._lastPrePasteHtml = { editorId, html: ed.innerHTML };
                            // Always insert tables, lists, dividers, and styled blocks via direct DOM Range so browsers never strip table borders or cell styles
                            const hasRichStructure = isSig || /<(table|thead|tbody|tr|td|th|hr|blockquote|pre|ul|ol)\b|border/i.test(cleanRichHtml);
                            if (hasRichStructure) {
                                insertRichFragmentDirectly(cleanRichHtml);
                            } else {
                                document.execCommand('insertHTML', false, cleanRichHtml);
                            }
                            if (!isSig) sanitizeLiveEditorDom(ed);
                            this.saveEditorSelection(editorId);
                            this.syncEditorContentBuffer(editorId);
                            if (clipPlain && clipPlain.trim()) {
                                this.showPasteModePill(editorId, clipPlain);
                            }
                            return;
                        }

                        if (clipPlain) {
                            e.preventDefault();
                            if (!forcePlain && clipPlain.includes('\t')) {
                                const tsvTableHtml = convertTabSeparatedTextToTableHtml(clipPlain);
                                if (tsvTableHtml) {
                                    this._lastPrePasteHtml = { editorId, html: ed.innerHTML };
                                    insertRichFragmentDirectly(tsvTableHtml);
                                    if (editorId !== 'sigEditor') sanitizeLiveEditorDom(ed);
                                    this.saveEditorSelection(editorId);
                                    this.syncEditorContentBuffer(editorId);
                                    this.showPasteModePill(editorId, clipPlain);
                                    return;
                                }
                            }
                            this.hidePasteModePill();
                            const plainHtml = convertPlainTextToEmailHtml(clipPlain);
                            document.execCommand('insertHTML', false, plainHtml);
                            sanitizeLiveEditorDom(ed);
                            this.saveEditorSelection(editorId);
                            this.syncEditorContentBuffer(editorId);
                            return;
                        }

                        const imgFile = Array.from(cb.files || []).find(f => f.type?.startsWith('image/'));
                        if (imgFile) {
                            e.preventDefault();
                            this.hidePasteModePill();
                            try {
                                const dataUrl = await compressImg(imgFile, 540);
                                this.insertImageElementAtCursor(editorId, dataUrl);
                                this.syncEditorContentBuffer(editorId);
                            } catch (_) {}
                        }
                    });
                    ed.addEventListener('mousedown', (e) => {
                        const fwdCtrl = e.target.closest('[data-pm-remove-fwd], [data-pm-remove-nested-quote]');
                        if (fwdCtrl && ed.contains(fwdCtrl)) {
                            e.preventDefault();
                            e.stopPropagation();
                        }
                    });
                    ed.addEventListener('click', (e) => {
                        this.activeEditorId = editorId;
                        const rmFwdBtn = e.target.closest('[data-pm-remove-fwd]');
                        if (rmFwdBtn && ed.contains(rmFwdBtn)) {
                            e.preventDefault();
                            e.stopPropagation();
                            this.removeForwardedChainMessage(editorId, rmFwdBtn.getAttribute('data-pm-remove-fwd'));
                            return;
                        }
                        const rmNestedBtn = e.target.closest('[data-pm-remove-nested-quote]');
                        if (rmNestedBtn && ed.contains(rmNestedBtn)) {
                            e.preventDefault();
                            e.stopPropagation();
                            this.removeNestedQuoteBlock(editorId, rmNestedBtn);
                            return;
                        }
                        const img = e.target.closest('img');
                        if (img && ed.contains(img)) {
                            e.preventDefault(); e.stopPropagation();
                            this.selectEditorImage(editorId, img);
                            return;
                        }
                        this.clearSelectedImage();
                        const anchor = e.target.closest('a');
                        if (anchor && ed.contains(anchor)) this.showAnchorBubble(editorId, anchor);
                        else this.hideMediaBubble();
                    });
                });
            },

            saveEditorSelection(editorId) {
                const ed = document.getElementById(editorId);
                const sel = window.getSelection();
                if (!ed || !sel || sel.rangeCount === 0) return;
                const range = sel.getRangeAt(0);
                if (ed.contains(range.commonAncestorContainer)) {
                    this.savedRanges[editorId] = range.cloneRange();
                }
            },

            ensureEditableBodyRange(ed) {
                if (!ed) return null;
                let targetBlock = null;
                for (const child of ed.childNodes) {
                    if (child.nodeType === 1 && (child.hasAttribute('data-pm-sig') || child.classList.contains('pm-fwd-history'))) {
                        break;
                    }
                    targetBlock = child;
                }
                if (!targetBlock) {
                    const p = document.createElement('p');
                    p.innerHTML = '<br>';
                    const sigOrFwd = ed.querySelector('[data-pm-sig], .pm-fwd-history');
                    if (sigOrFwd) ed.insertBefore(p, sigOrFwd);
                    else ed.appendChild(p);
                    targetBlock = p;
                }
                const range = document.createRange();
                if (targetBlock.nodeType === 3) {
                    range.setStart(targetBlock, targetBlock.textContent.length);
                } else if (targetBlock.firstChild && targetBlock.firstChild.nodeName === 'BR' && targetBlock.childNodes.length === 1) {
                    range.setStart(targetBlock, 0);
                } else {
                    range.selectNodeContents(targetBlock);
                    range.collapse(false);
                }
                range.collapse(true);
                return range;
            },

            restoreEditorSelection(editorId) {
                const ed = document.getElementById(editorId);
                if (!ed) return null;
                ed.focus({ preventScroll: true });
                const sel = window.getSelection();
                const saved = this.savedRanges[editorId];
                if (saved && sel && ed.contains(saved.commonAncestorContainer)) {
                    try {
                        sel.removeAllRanges();
                        sel.addRange(saved);
                        return saved;
                    } catch (_) {}
                }
                if (sel && sel.rangeCount > 0) {
                    const cur = sel.getRangeAt(0);
                    if (ed.contains(cur.commonAncestorContainer)) {
                        this.savedRanges[editorId] = cur.cloneRange();
                        return cur;
                    }
                }
                const fallback = this.ensureEditableBodyRange(ed);
                if (fallback && sel) {
                    try {
                        sel.removeAllRanges();
                        sel.addRange(fallback);
                        this.savedRanges[editorId] = fallback.cloneRange();
                        return fallback;
                    } catch (_) {}
                }
                return null;
            },

            clearSelectedImage() {
                document.querySelectorAll('.pm-selected-img').forEach(el => el.classList.remove('pm-selected-img'));
                this.selectedImg = null;
            },

            selectEditorImage(editorId, img) {
                this.clearSelectedImage();
                this.activeEditorId = editorId;
                this.selectedImg = img;
                img.classList.add('pm-selected-img');
                this.showImageBubble(editorId, img);
            },

            inspectCaretForLinkBubble(editorId) {
                if (this.selectedImg) return;
                const sel = window.getSelection();
                if (!sel || !sel.anchorNode) return;
                const el = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
                const anchor = el?.closest?.('a');
                const ed = document.getElementById(editorId);
                if (anchor && ed?.contains(anchor)) this.showAnchorBubble(editorId, anchor);
                else this.hideMediaBubble();
            },

            positionBubbleNear(targetEl) {
                const bubble = document.getElementById('editorMediaBubble');
                const rect = targetEl.getBoundingClientRect();
                bubble.classList.remove('hidden');
                const bw = bubble.offsetWidth || 320;
                const bh = bubble.offsetHeight || 38;
                let top = rect.bottom + 6;
                if (top + bh > window.innerHeight - 12) top = Math.max(12, rect.top - bh - 8);
                const left = Math.max(12, Math.min(rect.left, window.innerWidth - bw - 12));
                bubble.style.top = `${top}px`;
                bubble.style.left = `${left}px`;
            },

            showImageBubble(editorId, img) {
                const bubble = document.getElementById('editorMediaBubble');
                const parentLink = img.closest('a');
                const href = parentLink?.getAttribute('href') || '';
                const shortHref = href.length > 28 ? href.slice(0, 26) + '…' : href;
                bubble.innerHTML = `
                    <span class="font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1 pr-1 border-r border-slate-200 dark:border-slate-700">
                        <i class="ph-bold ph-image text-brand-600"></i> Picture
                    </span>
                    ${href ? `
                        <a href="${esc(href)}" target="_blank" rel="noopener noreferrer" class="text-brand-600 dark:text-brand-400 font-medium hover:underline max-w-[140px] truncate">${esc(shortHref)}</a>
                        <button type="button" onclick="app.openLinkModal('${editorId}', true)" class="px-2 py-0.5 rounded bg-brand-50 dark:bg-brand-500/20 text-brand-700 dark:text-brand-300 font-semibold">Edit Link</button>
                        <button type="button" onclick="app.unlinkSelectedImage()" class="px-2 py-0.5 rounded bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-300 font-semibold">Unlink</button>
                    ` : `
                        <button type="button" onclick="app.openLinkModal('${editorId}', true)" class="px-2 py-0.5 rounded bg-brand-600 hover:bg-brand-700 text-white font-semibold flex items-center gap-1">
                            <i class="ph-bold ph-link"></i> Add Link
                        </button>
                    `}
                    <span class="h-3.5 w-px bg-slate-200 dark:bg-slate-700"></span>
                    <button type="button" onclick="app.resizeSelectedImage('120px')" class="px-1.5 py-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800">S</button>
                    <button type="button" onclick="app.resizeSelectedImage('240px')" class="px-1.5 py-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800">M</button>
                    <button type="button" onclick="app.resizeSelectedImage('420px')" class="px-1.5 py-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800">L</button>
                    <button type="button" onclick="app.resizeSelectedImage('100%')" class="px-1.5 py-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800">100%</button>
                    <button type="button" onclick="app.removeSelectedImage()" class="p-1 rounded text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/15"><i class="ph-bold ph-trash"></i></button>
                `;
                this.positionBubbleNear(img);
            },

            showAnchorBubble(editorId, anchor) {
                this.selectedAnchor = anchor;
                const bubble = document.getElementById('editorMediaBubble');
                const href = anchor.getAttribute('href') || '#';
                const shortHref = href.length > 34 ? href.slice(0, 32) + '…' : href;
                bubble.innerHTML = `
                    <span class="text-slate-400 flex items-center gap-1"><i class="ph-bold ph-link text-brand-600"></i></span>
                    <a href="${esc(href)}" target="_blank" rel="noopener noreferrer" class="text-brand-600 dark:text-brand-400 font-semibold hover:underline max-w-[190px] truncate">${esc(shortHref)}</a>
                    <span class="text-slate-300 dark:text-slate-700">|</span>
                    <button type="button" onclick="app.openLinkModalForAnchor('${editorId}')" class="px-2 py-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold">Change</button>
                    <button type="button" onclick="app.unlinkSelectedAnchor()" class="px-2 py-0.5 rounded hover:bg-rose-50 dark:hover:bg-rose-500/15 font-semibold text-rose-600">Remove</button>
                `;
                this.positionBubbleNear(anchor);
            },

            hideMediaBubble() {
                document.getElementById('editorMediaBubble')?.classList.add('hidden');
            },

            showPasteModePill(editorId, plainText) {
                const ed = document.getElementById(editorId);
                const pill = document.getElementById('pasteModePill');
                if (!ed || !pill || !plainText) return;
                if (this._pastePillTimer) clearTimeout(this._pastePillTimer);
                this._lastRichPasteState = { editorId, plainText };

                pill.innerHTML = `
                    <i class="ph-bold ph-magic-wand text-emerald-400 text-xs"></i>
                    <span class="text-slate-200">Clean format applied</span>
                    <button type="button" onmousedown="event.preventDefault()" onclick="app.convertLastPasteToPlainText()" class="px-2 py-0.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold transition-colors">Match Plain Text</button>
                    <button type="button" onmousedown="event.preventDefault()" onclick="app.hidePasteModePill()" class="p-0.5 rounded text-slate-400 hover:text-white" title="Dismiss"><i class="ph-bold ph-x text-[10px]"></i></button>
                `;
                pill.classList.remove('hidden');

                const scrollWrap = ed.closest('#composeScrollArea');
                const rect = (scrollWrap || ed).getBoundingClientRect();
                const pw = pill.offsetWidth || 275;
                const ph = pill.offsetHeight || 32;
                const left = Math.max(10, Math.min(rect.right - pw - 10, window.innerWidth - pw - 10));
                const top = Math.max(10, Math.min(rect.bottom - ph - 8, window.innerHeight - ph - 10));
                pill.style.left = `${left}px`;
                pill.style.top = `${top}px`;

                this._pastePillTimer = setTimeout(() => this.hidePasteModePill(), 5500);
            },

            hidePasteModePill() {
                if (this._pastePillTimer) {
                    clearTimeout(this._pastePillTimer);
                    this._pastePillTimer = null;
                }
                document.getElementById('pasteModePill')?.classList.add('hidden');
            },

            convertLastPasteToPlainText() {
                const st = this._lastRichPasteState;
                this.hidePasteModePill();
                if (!st?.editorId || !st.plainText) return;
                const ed = document.getElementById(st.editorId);
                if (!ed) return;
                if (this._lastPrePasteHtml && this._lastPrePasteHtml.editorId === st.editorId) {
                    ed.innerHTML = this._lastPrePasteHtml.html;
                    this.restoreEditorSelection(st.editorId);
                } else {
                    ed.focus({ preventScroll: true });
                    document.execCommand('undo', false, null);
                }
                const plainHtml = convertPlainTextToEmailHtml(st.plainText);
                document.execCommand('insertHTML', false, plainHtml);
                sanitizeLiveEditorDom(ed);
                this.saveEditorSelection(st.editorId);
                this.syncEditorContentBuffer(st.editorId);
                this._lastRichPasteState = null;
                this._lastPrePasteHtml = null;
                this.toast('Switched pasted text to clean Plain Text');
            },

            async pasteAsPlainTextBtn(editorId) {
                const ed = document.getElementById(editorId);
                if (!ed) return;
                this.hidePasteModePill();
                this.restoreEditorSelection(editorId);
                try {
                    if (navigator.clipboard?.readText) {
                        const txt = await navigator.clipboard.readText();
                        if (txt) {
                            const plainHtml = convertPlainTextToEmailHtml(txt);
                            document.execCommand('insertHTML', false, plainHtml);
                            sanitizeLiveEditorDom(ed);
                            this.saveEditorSelection(editorId);
                            this.syncEditorContentBuffer(editorId);
                            this.toast('Pasted as plain text');
                            return;
                        }
                    }
                    this.toast('Press Ctrl+Shift+V (or Cmd+Shift+V) to paste plain text');
                } catch (_) {
                    this.toast('Press Ctrl+Shift+V (or Cmd+Shift+V) to paste plain text');
                }
            },

            resizeSelectedImage(maxWidthVal) {
                if (!this.selectedImg) return;
                this.selectedImg.style.width = maxWidthVal === '100%' ? '' : maxWidthVal;
                this.selectedImg.style.maxWidth = maxWidthVal;
                this.selectedImg.style.height = 'auto';
                this.syncEditorContentBuffer(this.activeEditorId);
                this.positionBubbleNear(this.selectedImg);
            },

            unlinkSelectedImage() {
                if (!this.selectedImg) return;
                const parentA = this.selectedImg.closest('a');
                if (parentA) { parentA.replaceWith(this.selectedImg); this.toast('Removed link from picture'); }
                this.syncEditorContentBuffer(this.activeEditorId);
                this.showImageBubble(this.activeEditorId, this.selectedImg);
            },

            removeSelectedImage() {
                if (!this.selectedImg) return;
                const edId = this.activeEditorId;
                const parentA = this.selectedImg.closest('a');
                if (parentA && parentA.childNodes.length === 1) parentA.remove();
                else this.selectedImg.remove();
                this.selectedImg = null;
                this.hideMediaBubble();
                this.syncEditorContentBuffer(edId);
            },

            unlinkSelectedAnchor() {
                const a = this.selectedAnchor;
                if (!a) return;
                const edId = this.activeEditorId;
                const frag = document.createDocumentFragment();
                while (a.firstChild) frag.appendChild(a.firstChild);
                a.replaceWith(frag);
                this.selectedAnchor = null;
                this.hideMediaBubble();
                this.syncEditorContentBuffer(edId);
                this.toast('Link removed');
            },

            openLinkModalForAnchor(editorId) {
                if (!this.selectedAnchor) return;
                const imgInside = this.selectedAnchor.querySelector('img');
                if (imgInside) { this.selectEditorImage(editorId, imgInside); this.openLinkModal(editorId, true); return; }
                this.linkModalState = {
                    editorId, mode: 'anchor',
                    linkType: (this.selectedAnchor.getAttribute('href') || '').startsWith('mailto:') ? 'email' : 'web',
                    targetImg: null, targetAnchor: this.selectedAnchor
                };
                this.populateAndShowLinkModal(this.selectedAnchor.textContent || '', (this.selectedAnchor.getAttribute('href') || '').replace(/^mailto:/i, ''), true);
            },

            openLinkModal(editorId, forceImage = false) {
                this.activeEditorId = editorId;
                const ed = document.getElementById(editorId);
                if (!ed) return;
                if ((forceImage || this.selectedImg) && this.selectedImg && ed.contains(this.selectedImg)) {
                    const parentA = this.selectedImg.closest('a');
                    const rawHref = parentA?.getAttribute('href') || '';
                    this.linkModalState = {
                        editorId, mode: 'image',
                        linkType: rawHref.toLowerCase().startsWith('mailto:') ? 'email' : 'web',
                        targetImg: this.selectedImg, targetAnchor: parentA || null
                    };
                    document.getElementById('linkImgThumb').src = this.selectedImg.src;
                    this.populateAndShowLinkModal('', rawHref.replace(/^mailto:/i, ''), Boolean(parentA));
                    return;
                }
                const range = this.restoreEditorSelection(editorId);
                if (range) {
                    const fragImg = range.cloneContents().querySelector?.('img');
                    if (fragImg) {
                        const domImg = [...ed.querySelectorAll('img')].find(i => i.src === fragImg.src);
                        if (domImg) { this.selectEditorImage(editorId, domImg); this.openLinkModal(editorId, true); return; }
                    }
                    const containerEl = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
                    const existingA = containerEl?.closest?.('a');
                    if (existingA && ed.contains(existingA)) {
                        this.selectedAnchor = existingA;
                        this.openLinkModalForAnchor(editorId);
                        return;
                    }
                }
                this.linkModalState = { editorId, mode: 'text', linkType: 'web', targetImg: null, targetAnchor: null };
                this.populateAndShowLinkModal(range ? range.toString() : '', '', false);
            },

            populateAndShowLinkModal(displayText, rawUrl, canRemove) {
                const isImg = this.linkModalState.mode === 'image';
                document.getElementById('linkModalTitle').textContent = isImg ? 'Insert / Edit Picture Link' : (canRemove ? 'Edit Link' : 'Insert Link');
                document.getElementById('linkImgPreviewWrap').classList.toggle('hidden', !isImg);
                document.getElementById('linkTextDisplayWrap').classList.toggle('hidden', isImg);
                document.getElementById('linkTextIn').value = displayText;
                document.getElementById('linkUrlIn').value = rawUrl;
                document.getElementById('linkRemoveBtn').classList.toggle('hidden', !canRemove);
                this.setLinkModalType(this.linkModalState.linkType);
                this.updateLinkTestHref();
                this.hideMediaBubble();
                this.openModal('linkModal');
                setTimeout(() => document.getElementById('linkUrlIn').focus(), 40);
            },

            setLinkModalType(type) {
                this.linkModalState.linkType = type;
                document.getElementById('linkTypeWebBtn').className = type === 'web' ? 'px-2.5 py-0.5 rounded-md font-semibold bg-white dark:bg-slate-700 shadow-2xs' : 'px-2.5 py-0.5 rounded-md font-medium text-slate-500';
                document.getElementById('linkTypeMailBtn').className = type === 'email' ? 'px-2.5 py-0.5 rounded-md font-semibold bg-white dark:bg-slate-700 shadow-2xs' : 'px-2.5 py-0.5 rounded-md font-medium text-slate-500';
                document.getElementById('linkUrlIn').placeholder = type === 'web' ? 'https://example.com' : 'name@company.com';
                this.updateLinkTestHref();
            },

            updateLinkTestHref() {
                document.getElementById('linkTestAnchor').href = normalizeHref(document.getElementById('linkUrlIn').value, this.linkModalState.linkType === 'email') || '#';
            },

            removeCurrentLinkFromModal() {
                if (this.linkModalState.mode === 'image' && this.linkModalState.targetImg) {
                    this.selectedImg = this.linkModalState.targetImg;
                    this.unlinkSelectedImage();
                } else if (this.linkModalState.targetAnchor) {
                    this.selectedAnchor = this.linkModalState.targetAnchor;
                    this.unlinkSelectedAnchor();
                }
                this.closeModal('linkModal');
            },

            applyLinkModal(e) {
                e.preventDefault();
                const { editorId, mode, linkType, targetImg, targetAnchor } = this.linkModalState;
                const ed = document.getElementById(editorId);
                const rawUrl = document.getElementById('linkUrlIn').value.trim();
                const href = normalizeHref(rawUrl, linkType === 'email');
                if (!ed || !href) return;

                if (mode === 'image' && targetImg && ed.contains(targetImg)) {
                    let parentA = targetImg.closest('a');
                    if (parentA && ed.contains(parentA)) {
                        parentA.setAttribute('href', href);
                        parentA.setAttribute('target', '_blank');
                        parentA.setAttribute('rel', 'noopener noreferrer');
                        parentA.style.display = 'inline-block';
                        parentA.style.textDecoration = 'none';
                    } else {
                        const a = document.createElement('a');
                        a.setAttribute('href', href);
                        a.setAttribute('target', '_blank');
                        a.setAttribute('rel', 'noopener noreferrer');
                        a.style.display = 'inline-block';
                        a.style.textDecoration = 'none';
                        targetImg.parentNode.insertBefore(a, targetImg);
                        a.appendChild(targetImg);
                    }
                    targetImg.style.border = '0';
                    this.syncEditorContentBuffer(editorId);
                    this.closeModal('linkModal');
                    this.selectEditorImage(editorId, targetImg);
                    this.toast('Link attached to picture');
                    return;
                }

                const labelText = document.getElementById('linkTextIn').value.trim() || rawUrl;
                if (mode === 'anchor' && targetAnchor && ed.contains(targetAnchor)) {
                    targetAnchor.setAttribute('href', href);
                    targetAnchor.setAttribute('target', '_blank');
                    targetAnchor.setAttribute('rel', 'noopener noreferrer');
                    if (!targetAnchor.querySelector('img')) {
                        targetAnchor.textContent = labelText;
                    }
                    this.syncEditorContentBuffer(editorId);
                    this.closeModal('linkModal');
                    this.toast('Link updated');
                    return;
                }

                const range = this.restoreEditorSelection(editorId);
                const a = document.createElement('a');
                a.setAttribute('href', href);
                a.setAttribute('target', '_blank');
                a.setAttribute('rel', 'noopener noreferrer');
                a.textContent = labelText;
                if (range && ed.contains(range.commonAncestorContainer)) {
                    range.deleteContents();
                    range.insertNode(a);
                    const after = document.createRange();
                    after.setStartAfter(a); after.collapse(true);
                    const sel = window.getSelection();
                    sel.removeAllRanges(); sel.addRange(after);
                    this.savedRanges[editorId] = after.cloneRange();
                } else {
                    ed.appendChild(a);
                }
                this.syncEditorContentBuffer(editorId);
                this.closeModal('linkModal');
                this.toast('Link inserted');
            },

            positionFloatingPopover(menuEl, btnEl, alignRight = false, maxDesiredHeight = 270) {
                if (!menuEl || !btnEl) return;
                menuEl.style.visibility = 'hidden';
                menuEl.style.maxHeight = `${maxDesiredHeight}px`;
                menuEl.classList.remove('hidden');

                const rect = btnEl.getBoundingClientRect();
                const menuW = Math.min(menuEl.offsetWidth || 256, window.innerWidth - 16);
                const naturalH = menuEl.scrollHeight || 200;
                const spaceBelow = window.innerHeight - rect.bottom - 12;
                const spaceAbove = rect.top - 12;

                if (spaceBelow >= Math.min(naturalH, 210) || spaceBelow >= spaceAbove) {
                    const maxH = Math.min(maxDesiredHeight, Math.max(135, spaceBelow));
                    menuEl.style.top = `${Math.max(8, rect.bottom + 6)}px`;
                    menuEl.style.bottom = 'auto';
                    menuEl.style.maxHeight = `${maxH}px`;
                } else {
                    const maxH = Math.min(maxDesiredHeight, Math.max(135, spaceAbove));
                    menuEl.style.top = 'auto';
                    menuEl.style.bottom = `${Math.max(8, window.innerHeight - rect.top + 6)}px`;
                    menuEl.style.maxHeight = `${maxH}px`;
                }

                let left = alignRight ? (rect.right - menuW) : rect.left;
                left = Math.max(8, Math.min(left, window.innerWidth - menuW - 8));
                menuEl.style.left = `${left}px`;
                menuEl.style.right = 'auto';
                menuEl.style.visibility = '';
                this._floatingMenuOpenedAt = Date.now();
            },

            syncEditorContentBuffer(editorId) {
                if (editorId === 'composeEditor') {
                    this.syncActiveComposeSessionFromDOM();
                    if (this.composeFwdChain) this.renderForwardChainBar('composeEditor');
                } else if (editorId === 'inlineReplyEditor') {
                    if (this.inlineFwdChain) this.renderForwardChainBar('inlineReplyEditor');
                } else if (editorId === 'sigEditor') {
                    this.syncSigStudioEditorBuffer(true);
                }
            },

            detectEditorFontSizePx(editorId) {
                const ed = document.getElementById(editorId);
                if (!ed) return this.editorActiveFontSize[editorId] || 14;
                const sel = window.getSelection();
                let range = null;
                if (sel && sel.rangeCount > 0 && ed.contains(sel.anchorNode)) {
                    range = sel.getRangeAt(0);
                } else if (this.savedRanges[editorId] && ed.contains(this.savedRanges[editorId].startContainer)) {
                    range = this.savedRanges[editorId];
                }
                if (!range) return this.editorActiveFontSize[editorId] || 14;

                let node = range.startContainer;
                if (!range.collapsed && node.nodeType === 1 && node.childNodes[range.startOffset]) {
                    node = node.childNodes[range.startOffset];
                }
                const el = node.nodeType === 1 ? node : node.parentElement;
                if (el && ed.contains(el)) {
                    const explicitSpan = el.closest?.('[data-pm-fontsize]');
                    if (explicitSpan && ed.contains(explicitSpan)) {
                        const parsed = parseInt(explicitSpan.getAttribute('data-pm-fontsize'), 10);
                        if (parsed >= 8 && parsed <= 96) return parsed;
                    }
                    const computed = parseFloat(window.getComputedStyle(el).fontSize);
                    if (!isNaN(computed) && computed >= 8 && computed <= 96) return Math.round(computed);
                }
                return this.editorActiveFontSize[editorId] || 14;
            },

            refreshEditorToolbarReadout(editorId) {
                const px = this.detectEditorFontSizePx(editorId);
                this.editorActiveFontSize[editorId] = px;
                const lbl = document.getElementById(`${editorId}SizeLabel`);
                if (lbl) lbl.textContent = String(px);
            },

            toggleFontSizeMenu(editorId, btnEl) {
                const pop = document.getElementById('editorSizePopover');
                if (!pop) return;
                const isSameOpen = !pop.classList.contains('hidden') && this.sizePopoverEditorId === editorId;
                this.closeAllPopovers();
                if (isSameOpen) return;

                this.sizePopoverEditorId = editorId;
                const curPx = this.detectEditorFontSizePx(editorId);
                const presets = [
                    { px: 8, tag: '' }, { px: 9, tag: '' }, { px: 10, tag: 'Small' },
                    { px: 11, tag: '' }, { px: 12, tag: '' }, { px: 13, tag: '' },
                    { px: 14, tag: 'Normal' }, { px: 16, tag: '' }, { px: 18, tag: 'Medium' },
                    { px: 20, tag: '' }, { px: 22, tag: '' }, { px: 24, tag: 'Large' },
                    { px: 28, tag: '' }, { px: 32, tag: 'Huge' }, { px: 36, tag: '' },
                    { px: 48, tag: '' }, { px: 72, tag: '' }
                ];

                pop.innerHTML = `
                    <div class="px-2.5 pb-2 mb-1 border-b border-slate-100 dark:border-slate-800">
                        <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Text Size (px)</div>
                        <div class="flex items-center gap-1">
                            <input id="customFontSizeInput" type="number" min="8" max="96" value="${curPx}" onkeydown="if(event.key==='Enter'){event.preventDefault();app.applyEditorFontSize('${editorId}', this.value, true);}" class="w-full px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono font-bold text-xs outline-none focus:border-brand-500 select-text">
                            <button type="button" onmousedown="event.preventDefault()" onclick="app.applyEditorFontSize('${editorId}', document.getElementById('customFontSizeInput')?.value, true)" class="px-2.5 py-1 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold shrink-0">Set</button>
                        </div>
                    </div>
                    <div class="max-h-52 overflow-y-auto overscroll-contain py-0.5">
                        ${presets.map(p => {
                            const active = p.px === curPx;
                            return `
                                <button type="button" data-size-opt="${p.px}" onmousedown="event.preventDefault()" onclick="app.applyEditorFontSize('${editorId}', ${p.px}, true)" class="w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 transition-colors ${active ? 'bg-brand-50 dark:bg-brand-500/20 text-brand-700 dark:text-emerald-300 font-bold' : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'}">
                                    <span class="font-mono text-xs">${p.px}px</span>
                                    <span class="text-[10px] text-slate-400 ml-auto">${p.tag}</span>
                                    ${active ? '<i class="ph-bold ph-check text-brand-600 dark:text-emerald-400"></i>' : '<span class="w-3"></span>'}
                                </button>
                            `;
                        }).join('')}
                    </div>
                `;
                this.positionFloatingPopover(pop, btnEl || document.getElementById(`${editorId}SizeBtn`), false, 290);
                requestAnimationFrame(() => {
                    pop.querySelector(`[data-size-opt="${curPx}"]`)?.scrollIntoView({ block: 'nearest' });
                });
            },

            changeEditorFontSize(editorId, stepDelta) {
                const steps = [8, 9, 10, 11, 12, 13, 14, 16, 18, 20, 22, 24, 28, 32, 36, 48, 72];
                const curPx = this.editorActiveFontSize[editorId] || this.detectEditorFontSizePx(editorId);
                let idx = steps.findIndex(s => s >= curPx);
                if (idx === -1) idx = steps.length - 1;
                else if (steps[idx] > curPx && stepDelta > 0) idx = Math.max(0, idx - 1);
                const nextPx = steps[Math.max(0, Math.min(steps.length - 1, idx + (stepDelta > 0 ? 1 : -1)))];
                this.applyEditorFontSize(editorId, nextPx, false);
            },

            resetEditorFontSize(editorId) {
                this.applyEditorFontSize(editorId, 14, true);
            },

            applyEditorFontSize(editorId, rawPx, closeMenu = true) {
                const ed = document.getElementById(editorId);
                const px = Math.max(8, Math.min(96, Math.round(Number(rawPx) || 14)));
                if (!ed) return;

                this.editorActiveFontSize[editorId] = px;
                const lbl = document.getElementById(`${editorId}SizeLabel`);
                if (lbl) lbl.textContent = String(px);

                let range = this.restoreEditorSelection(editorId);
                const sel = window.getSelection();
                if (!range || !sel) return;

                if (range.collapsed && editorId !== 'sigEditor') {
                    const anc = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
                    if (anc?.closest?.('[data-pm-sig], .pm-fwd-history')) {
                        range = this.ensureEditableBodyRange(ed);
                        sel.removeAllRanges();
                        sel.addRange(range);
                    }
                }

                if (!range.collapsed) {
                    if (range.endContainer.nodeType === 3 && range.endOffset < range.endContainer.nodeValue.length) {
                        range.endContainer.splitText(range.endOffset);
                    }
                    if (range.startContainer.nodeType === 3 && range.startOffset > 0) {
                        const sameNode = range.endContainer === range.startContainer;
                        const origEnd = range.endOffset;
                        const origStart = range.startOffset;
                        const mid = range.startContainer.splitText(origStart);
                        range.setStartBefore(mid);
                        if (sameNode) range.setEnd(mid, Math.max(0, origEnd - origStart));
                    }

                    const textNodes = [];
                    const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT, null);
                    let tn;
                    while ((tn = walker.nextNode())) {
                        if (!tn.nodeValue) continue;
                        if (editorId !== 'sigEditor' && tn.parentElement?.closest?.('[data-pm-sig], .pm-fwd-history')) continue;
                        if (!/\S/.test(tn.nodeValue) && ['DIV', 'UL', 'OL', 'TR', 'TBODY', 'TABLE'].includes(tn.parentElement?.tagName)) continue;
                        try {
                            if (range.comparePoint(tn, 0) >= 0 && range.comparePoint(tn, tn.nodeValue.length) <= 0) {
                                textNodes.push(tn);
                            }
                        } catch (_) {}
                    }

                    if (textNodes.length) {
                        textNodes.forEach(node => {
                            const parent = node.parentElement;
                            if (parent && parent.tagName === 'SPAN' && parent.hasAttribute('data-pm-fontsize') && parent.childNodes.length === 1) {
                                parent.setAttribute('data-pm-fontsize', String(px));
                                parent.style.fontSize = `${px}px`;
                                parent.style.lineHeight = '1.45';
                            } else {
                                const sp = document.createElement('span');
                                sp.setAttribute('data-pm-fontsize', String(px));
                                sp.style.fontSize = `${px}px`;
                                sp.style.lineHeight = '1.45';
                                node.parentNode.insertBefore(sp, node);
                                sp.appendChild(node);
                            }
                            const li = node.parentElement?.closest?.('li');
                            if (li && ed.contains(li)) li.style.fontSize = `${px}px`;
                        });

                        const firstT = textNodes[0];
                        const lastT = textNodes[textNodes.length - 1];
                        const nr = document.createRange();
                        nr.setStart(firstT, 0);
                        nr.setEnd(lastT, lastT.nodeValue.length);
                        sel.removeAllRanges();
                        sel.addRange(nr);
                        this.savedRanges[editorId] = nr.cloneRange();
                    }
                } else {
                    const anchorEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
                    const existingSized = anchorEl?.closest?.('span[data-pm-fontsize]');
                    if (existingSized && ed.contains(existingSized) && (existingSized.textContent || '').replace(/\u200B/g, '') === '') {
                        existingSized.setAttribute('data-pm-fontsize', String(px));
                        existingSized.style.fontSize = `${px}px`;
                    } else {
                        const sp = document.createElement('span');
                        sp.setAttribute('data-pm-fontsize', String(px));
                        sp.style.fontSize = `${px}px`;
                        sp.style.lineHeight = '1.45';
                        const zwsp = document.createTextNode('\u200B');
                        sp.appendChild(zwsp);
                        if (existingSized && ed.contains(existingSized) && range.endOffset === (range.endContainer.nodeValue?.length ?? range.endContainer.childNodes.length)) {
                            existingSized.after(sp);
                        } else {
                            range.insertNode(sp);
                        }
                        const caret = document.createRange();
                        caret.setStart(zwsp, 1);
                        caret.collapse(true);
                        sel.removeAllRanges();
                        sel.addRange(caret);
                        this.savedRanges[editorId] = caret.cloneRange();
                    }
                }

                this.syncEditorContentBuffer(editorId);
                if (closeMenu) document.getElementById('editorSizePopover')?.classList.add('hidden');
            },

            toggleColorPickerMenu(editorId, btnEl) {
                const pop = document.getElementById('editorColorPopover');
                if (!pop) return;
                const isSameOpen = !pop.classList.contains('hidden') && this.colorPopoverEditorId === editorId;
                this.closeAllPopovers();
                if (isSameOpen) return;

                this.colorPopoverEditorId = editorId;
                const activeHex = this.editorLastColor[editorId] || '#4f46e5';
                const swatches = [
                    { hex: '#0f172a', name: 'Black' },
                    { hex: '#475569', name: 'Slate' },
                    { hex: '#dc2626', name: 'Red' },
                    { hex: '#e11d48', name: 'Rose' },
                    { hex: '#ea580c', name: 'Orange' },
                    { hex: '#d97706', name: 'Amber' },
                    { hex: '#16a34a', name: 'Green' },
                    { hex: '#059669', name: 'Emerald' },
                    { hex: '#0d9488', name: 'Teal' },
                    { hex: '#0284c7', name: 'Sky' },
                    { hex: '#2563eb', name: 'Blue' },
                    { hex: '#4f46e5', name: 'Indigo' },
                    { hex: '#7c3aed', name: 'Purple' },
                    { hex: '#c026d3', name: 'Fuchsia' },
                    { hex: '#db2777', name: 'Pink' },
                    { hex: '#78350f', name: 'Brown' }
                ];

                pop.innerHTML = `
                    <div class="flex items-center justify-between pb-1.5 border-b border-slate-100 dark:border-slate-800">
                        <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Text Color</span>
                        <button type="button" onmousedown="event.preventDefault()" onclick="app.resetEditorTextColor('${editorId}')" class="text-[11px] font-semibold text-slate-500 hover:text-rose-500">Default</button>
                    </div>
                    <div class="grid grid-cols-8 gap-1.5">
                        ${swatches.map(sw => `
                            <button type="button" onmousedown="event.preventDefault()" onclick="app.applyTextColor('${editorId}', '${sw.hex}', true)" title="${sw.name} (${sw.hex})" class="pm-color-swatch w-5 h-5 rounded-full border border-black/15 dark:border-white/20 hover:scale-110 transition-transform ${activeHex.toLowerCase() === sw.hex ? 'ring-2 ring-offset-1 ring-brand-500 dark:ring-offset-black' : ''}" style="background-color:${sw.hex};"></button>
                        `).join('')}
                    </div>
                    <div class="pt-1.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                        <span class="text-[11px] font-medium text-slate-600 dark:text-slate-300">Custom color</span>
                        <label onmousedown="app.saveEditorSelection('${editorId}')" class="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer font-mono text-[10.5px]">
                            <input type="color" value="${activeHex}" oninput="app.applyTextColor('${editorId}', this.value, false)" onchange="app.applyTextColor('${editorId}', this.value, true)" class="w-4 h-4 rounded border-0 p-0 bg-transparent cursor-pointer">
                            <span>Pick…</span>
                        </label>
                    </div>
                `;
                this.positionFloatingPopover(pop, btnEl || document.getElementById(`${editorId}ColorBtn`), false, 240);
            },

            applyTextColor(editorId, hexColor, closeMenu = true) {
                const ed = document.getElementById(editorId);
                if (!ed || !hexColor) return;
                this.editorLastColor[editorId] = hexColor;
                const bar = document.getElementById(`${editorId}ColorBar`);
                if (bar) bar.style.backgroundColor = hexColor;

                const range = this.restoreEditorSelection(editorId);
                const sel = window.getSelection();
                if (!range || !sel) return;

                if (!range.collapsed) {
                    const sentinel = '#010203';
                    try { document.execCommand('styleWithCSS', false, false); } catch (_) {}
                    document.execCommand('foreColor', false, sentinel);
                    const createdFonts = [...ed.querySelectorAll('font[color]')].filter(fn => {
                        const c = (fn.getAttribute('color') || '').toLowerCase();
                        return c === sentinel || c === 'rgb(1, 2, 3)';
                    });
                    const convertedSpans = [];
                    createdFonts.forEach(fn => {
                        const sp = document.createElement('span');
                        sp.setAttribute('data-pm-color', '1');
                        sp.style.color = hexColor;
                        sp.style.setProperty('--pm-fg', hexColor);
                        while (fn.firstChild) sp.appendChild(fn.firstChild);
                        sp.querySelectorAll('[data-pm-color], [style*="color"], font[color]').forEach(inner => {
                            inner.style.color = '';
                            inner.style.removeProperty('--pm-fg');
                            inner.removeAttribute('data-pm-color');
                            if (inner.tagName === 'FONT') inner.removeAttribute('color');
                        });
                        fn.replaceWith(sp);
                        convertedSpans.push(sp);
                    });
                    if (convertedSpans.length) {
                        const newRange = document.createRange();
                        newRange.setStartBefore(convertedSpans[0]);
                        newRange.setEndAfter(convertedSpans[convertedSpans.length - 1]);
                        sel.removeAllRanges();
                        sel.addRange(newRange);
                        this.savedRanges[editorId] = newRange.cloneRange();
                    }
                } else {
                    const anchorEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
                    const existingColored = anchorEl?.closest?.('span[data-pm-color]');
                    if (existingColored && ed.contains(existingColored) && (existingColored.textContent || '').replace(/\u200B/g, '') === '') {
                        existingColored.style.color = hexColor;
                        existingColored.style.setProperty('--pm-fg', hexColor);
                    } else {
                        const sp = document.createElement('span');
                        sp.setAttribute('data-pm-color', '1');
                        sp.style.color = hexColor;
                        sp.style.setProperty('--pm-fg', hexColor);
                        const zwsp = document.createTextNode('\u200B');
                        sp.appendChild(zwsp);
                        range.insertNode(sp);
                        const caret = document.createRange();
                        caret.setStart(zwsp, 1);
                        caret.collapse(true);
                        sel.removeAllRanges();
                        sel.addRange(caret);
                        this.savedRanges[editorId] = caret.cloneRange();
                    }
                }

                this.syncEditorContentBuffer(editorId);
                if (closeMenu) document.getElementById('editorColorPopover')?.classList.add('hidden');
            },

            resetEditorTextColor(editorId) {
                const ed = document.getElementById(editorId);
                if (!ed) return;
                const range = this.restoreEditorSelection(editorId);
                const sel = window.getSelection();
                if (range && !range.collapsed && sel) {
                    const sentinel = '#010203';
                    try { document.execCommand('styleWithCSS', false, false); } catch (_) {}
                    document.execCommand('foreColor', false, sentinel);
                    const createdFonts = [...ed.querySelectorAll('font[color]')].filter(fn => {
                        const c = (fn.getAttribute('color') || '').toLowerCase();
                        return c === sentinel || c === 'rgb(1, 2, 3)';
                    });
                    const unwrappedNodes = [];
                    createdFonts.forEach(fn => {
                        fn.querySelectorAll('[data-pm-color], [style*="color"], font[color]').forEach(inner => {
                            inner.style.color = '';
                            inner.removeAttribute('data-pm-color');
                            if (inner.tagName === 'FONT') inner.removeAttribute('color');
                        });
                        const sp = document.createElement('span');
                        while (fn.firstChild) sp.appendChild(fn.firstChild);
                        fn.replaceWith(sp);
                        unwrappedNodes.push(sp);
                    });
                    if (unwrappedNodes.length) {
                        const nr = document.createRange();
                        nr.setStartBefore(unwrappedNodes[0]);
                        nr.setEndAfter(unwrappedNodes[unwrappedNodes.length - 1]);
                        sel.removeAllRanges();
                        sel.addRange(nr);
                        this.savedRanges[editorId] = nr.cloneRange();
                    }
                } else if (range && sel) {
                    const anchorEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
                    const coloredAncestor = anchorEl?.closest?.('[data-pm-color], font[color]');
                    if (coloredAncestor && ed.contains(coloredAncestor)) {
                        const after = document.createRange();
                        after.setStartAfter(coloredAncestor);
                        after.collapse(true);
                        const zwsp = document.createTextNode('\u200B');
                        after.insertNode(zwsp);
                        const caret = document.createRange();
                        caret.setStart(zwsp, 1);
                        caret.collapse(true);
                        sel.removeAllRanges();
                        sel.addRange(caret);
                        this.savedRanges[editorId] = caret.cloneRange();
                    }
                }
                this.syncEditorContentBuffer(editorId);
                document.getElementById('editorColorPopover')?.classList.add('hidden');
            },

            promptImageUrl(editorId) {
                this.saveEditorSelection(editorId);
                this.imgUrlTargetEditor = editorId;
                document.getElementById('imgUrlModalInput').value = '';
                document.getElementById('imgUrlModalLink').value = '';
                this.openModal('imgUrlModal');
                setTimeout(() => document.getElementById('imgUrlModalInput').focus(), 40);
            },

            applyImgUrlModal(e) {
                e.preventDefault();
                const imgUrl = document.getElementById('imgUrlModalInput').value.trim();
                const clickUrl = document.getElementById('imgUrlModalLink').value.trim();
                if (!imgUrl) return;
                this.insertImageElementAtCursor(this.imgUrlTargetEditor, imgUrl, clickUrl ? normalizeHref(clickUrl) : '');
                this.closeModal('imgUrlModal');
            },

            insertImageElementAtCursor(editorId, src, optionalHref = '') {
                const ed = document.getElementById(editorId);
                if (!ed) return;
                const img = document.createElement('img');
                img.src = src; img.setAttribute('referrerpolicy', 'no-referrer');
                img.style.maxWidth = '280px'; img.style.height = 'auto'; img.style.borderRadius = '8px';
                let node = img;
                if (optionalHref) {
                    const a = document.createElement('a');
                    a.href = optionalHref; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.style.display = 'inline-block';
                    a.appendChild(img);
                    node = a;
                }
                const range = this.restoreEditorSelection(editorId);
                if (range && ed.contains(range.commonAncestorContainer)) {
                    range.collapse(false);
                    range.insertNode(node);
                } else {
                    const p = document.createElement('p');
                    p.appendChild(node);
                    ed.appendChild(p);
                }
                this.syncEditorContentBuffer(editorId);
                setTimeout(() => this.selectEditorImage(editorId, img), 30);
            },

};
