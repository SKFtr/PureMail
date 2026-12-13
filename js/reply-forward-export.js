// PureMail v45 — Inline Reply, Forward Chain Editor, Document Viewer & History Export
import { doc, esc, formatInboxDateTime, sleep, extractCleanEmailList, formatEmailsOnly, b64EncodeUtf8, encodeMimeSubject, encodeStandardBase64Wrapped, serializeGmailMimePartToEml, normalizeInlineBodyAttachmentChips } from './shared.js?v=56';

export const replyForwardExportMethods = {
            // =====================================================================
            // REPLY, FORWARD, DRAFTS, SIGNATURES & SEND PIPELINE
            // =====================================================================
            getInlineTargetMessage(t) {
                if (!t?.messages?.length) return {};
                if (this.inlineReplyState?.msgId) {
                    const found = t.messages.find(m => m.id === this.inlineReplyState.msgId);
                    if (found) return found;
                }
                return t.messages[t.messages.length - 1] || {};
            },

            extractOwnReplyBodyHtml(rawBodyHtml, stripTrailingThreadQuotes = false) {
                if (!rawBodyHtml) return '<p></p>';
                try {
                    const doc = new DOMParser().parseFromString(rawBodyHtml, 'text/html');
                    const root = doc.querySelector('.gmail-html-body') || doc.body;
                    if (stripTrailingThreadQuotes) {
                        const clone = root.cloneNode(true);

                        // 0. Plain-text email quote tail stripping (e.g. "On ... wrote:\n> ..." or "-----Original Message-----")
                        const plainPre = clone.children.length === 1 && clone.firstElementChild?.classList?.contains('whitespace-pre-wrap')
                            ? clone.firstElementChild
                            : null;
                        if (plainPre) {
                            let txt = plainPre.textContent || '';
                            const patterns = [
                                /\r?\n\s*On\s+[\s\S]{3,240}?wrote:\s*\r?\n\s*>[\s\S]*$/i,
                                /\r?\n\s*-{4,}\s*Original Message\s*-{4,}[\s\S]*$/i,
                                /\r?\n\s*_{8,}\s*\r?\n\s*From:\s+[\s\S]*$/i
                            ];
                            for (const rx of patterns) {
                                const stripped = txt.replace(rx, '').trimEnd();
                                if (stripped.trim().length > 0 && stripped.length < txt.length) {
                                    txt = stripped;
                                    break;
                                }
                            }
                            plainPre.textContent = txt;
                            return clone.innerHTML;
                        }

                        // 1. Remove standard Gmail, Yahoo, ProtonMail, Zoho & PureMail trailing thread-quote containers
                        clone.querySelectorAll('.gmail_quote, .gmail_quote_container, .gmail_extra, .yahoo_quoted, .protonmail_quote, .zoho_quote, blockquote.iosymail, .pm-fwd-history').forEach(q => q.remove());

                        // 2. Remove Outlook #appendonsend / #divRplyFwdMsg / Word MSO border-top From:/Sent: trailing thread history
                        let outlookMarker = clone.querySelector('#divRplyFwdMsg, #appendonsend');
                        if (!outlookMarker) {
                            outlookMarker = [...clone.querySelectorAll('div[style*="border-top"], hr')].find(el => {
                                const checkTxt = ((el.tagName === 'HR' ? el.nextElementSibling?.textContent : el.textContent) || '').trim();
                                return /^From:\s+.+(Sent|Date):\s+/is.test(checkTxt);
                            }) || null;
                        }
                        if (outlookMarker && outlookMarker.parentElement) {
                            let cur = outlookMarker;
                            if (cur.previousElementSibling?.tagName === 'HR') cur.previousElementSibling.remove();
                            while (cur) {
                                const nxt = cur.nextSibling;
                                cur.remove();
                                cur = nxt;
                            }
                        }

                        // 3. Remove trailing Apple Mail / Thunderbird blockquote[type="cite"] OR blockquote preceded by "On ... wrote:"
                        [...clone.querySelectorAll('blockquote')].forEach(bq => {
                            const isCite = bq.getAttribute('type') === 'cite';
                            const prev = bq.previousElementSibling;
                            const prevTxt = (prev?.textContent || '').trim();
                            const hasWroteIntro = /wrote:\s*$/i.test(prevTxt) && prevTxt.length < 260;
                            if (isCite || hasWroteIntro) {
                                if (hasWroteIntro && prev) prev.remove();
                                bq.remove();
                            }
                        });

                        // Trim trailing empty <br> or empty wrapper divs left behind
                        while (clone.lastElementChild && (clone.lastElementChild.tagName === 'BR' || (!(clone.lastElementChild.textContent || '').trim() && !clone.lastElementChild.querySelector('img, table, hr')))) {
                            clone.lastElementChild.remove();
                        }
                        const hasOwnVisibleContent = (clone.textContent || '').replace(/\u00a0/g, ' ').trim().length > 0 || Boolean(clone.querySelector('img, table, hr'));
                        if (hasOwnVisibleContent) {
                            return clone.innerHTML;
                        }
                    }

                    // For single-message threads or messages whose only content is a quoted chain, make nested quote blocks individually crossable too!
                    root.querySelectorAll('.gmail_quote, blockquote[type="cite"]').forEach(qEl => {
                        if (qEl.tagName === 'BLOCKQUOTE' && qEl.parentElement?.classList?.contains('gmail_quote')) return;
                        qEl.classList.add('pm-fwd-nested-quote');
                        if (!qEl.style.position) qEl.style.position = 'relative';
                        if (!qEl.querySelector(':scope > [data-pm-remove-nested-quote]')) {
                            const btn = doc.createElement('span');
                            btn.className = 'pm-fwd-ctrl';
                            btn.setAttribute('contenteditable', 'false');
                            btn.setAttribute('data-pm-remove-nested-quote', '1');
                            btn.setAttribute('title', 'Cross out this quoted reply from forward');
                            btn.style.cssText = 'float:right;margin:0 0 4px 8px;padding:1px 7px;border-radius:9999px;font-size:10.5px;font-weight:600;line-height:1.4;display:inline-flex;align-items:center;gap:3px;';
                            btn.innerHTML = '&times; Remove quote';
                            qEl.insertBefore(btn, qEl.firstChild);
                        }
                    });
                    return root.innerHTML;
                } catch (_) {
                    return rawBodyHtml;
                }
            },

            buildSingleForwardItemHtml(t, m, orderIdx, isFirstInChain, totalInChain) {
                const stripQuotes = totalInChain > 1 && orderIdx > 0;
                const cleanMsgHtml = this.extractOwnReplyBodyHtml(m.bodyHtml, stripQuotes);
                const senderLabel = m.senderName || m.senderEmail || 'Sender';
                const headingText = isFirstInChain
                    ? '---------- Forwarded message ---------'
                    : `---------- Reply from ${senderLabel} ---------`;
                const removeBtnHtml = `
                    <span class="pm-fwd-ctrl" contenteditable="false" data-pm-remove-fwd="${esc(m.id)}" title="Cross out &amp; remove this reply from the forwarded message" style="float:right;margin:0 0 4px 8px;padding:2px 8px;border-radius:9999px;font-size:11px;font-weight:600;line-height:1.35;display:inline-flex;align-items:center;gap:4px;">
                        <span style="font-size:13px;line-height:1;">&times;</span><span>Remove</span>
                    </span>
                `;
                return `
                    <div class="pm-fwd-item" data-pm-fwd-id="${esc(m.id)}" data-pm-fwd-order="${orderIdx}" data-pm-fwd-sender="${esc(senderLabel)}" style="margin-top:${isFirstInChain ? '8px' : '14px'};padding-left:12px;border-left:2px solid #cbd5e1;">
                        <div style="font-size:12px;color:#64748b;margin-bottom:6px;">
                            ${removeBtnHtml}
                            <strong data-pm-fwd-heading="1">${esc(headingText)}</strong><br>
                            From: <strong>${esc(m.senderName)}</strong> &lt;${esc(m.senderEmail)}&gt;<br>
                            Date: ${esc(m.timestamp)}<br>
                            Subject: ${esc(m.subject || t.subject)}<br>
                            To: ${esc(m.to || t.accountEmail)}
                            ${m.cc ? `<br>Cc: ${esc(m.cc)}` : ''}
                        </div>
                        <div class="pm-fwd-item-body" style="clear:both;">${cleanMsgHtml}</div>
                    </div>
                `;
            },

            buildForwardedThreadHtml(t, upToMsg = null) {
                const fullList = (t.messages || []).filter(m => !m.isDraft);
                const list = fullList.length ? fullList : (t.messages || []);
                const targetIdx = upToMsg ? list.findIndex(m => m.id === upToMsg.id) : -1;
                const initialRemoved = new Set();
                if (targetIdx >= 0 && targetIdx < list.length - 1) {
                    // When Forward is clicked on an earlier message in a multi-message thread, keep chain #1..#targetIdx and pre-cross later replies (still restorable in Chain Bar!)
                    list.slice(targetIdx + 1).forEach(laterM => initialRemoved.add(laterM.id));
                }

                const cachedHtml = {};
                let keptVisibleIdx = 0;
                const itemsMeta = list.map((m, idx) => {
                    const isInitiallyKept = !initialRemoved.has(m.id);
                    const isFirstKept = isInitiallyKept && keptVisibleIdx === 0;
                    if (isInitiallyKept) keptVisibleIdx++;
                    const itemHtml = this.buildSingleForwardItemHtml(t, m, idx, isFirstKept, list.length);
                    cachedHtml[m.id] = itemHtml;
                    return {
                        id: m.id,
                        order: idx,
                        sender: m.senderName || m.senderEmail || `Message ${idx + 1}`,
                        timestamp: m.timestamp || '',
                        attachments: (m.attachments || []).filter(a => a && !a.usedInline && !(/^noname(\..*)?$/i.test(String(a.name || '').trim()) && String(a.mimeType || '').toLowerCase().startsWith('image/')))
                    };
                });
                this.inlineFwdChain = {
                    threadKey: t.compositeKey,
                    items: itemsMeta,
                    removedIds: initialRemoved,
                    cachedHtml
                };
                const blocks = itemsMeta.filter(it => !initialRemoved.has(it.id)).map(it => cachedHtml[it.id]).join('');
                return `<p><br></p>${this.getSignatureBlockHtml(t.accountEmail, 'reply')}<div class="pm-fwd-history" style="margin-top:16px;">${blocks}</div>`;
            },

            getFwdChainStateForEditor(editorId) {
                return editorId === 'composeEditor' ? this.composeFwdChain : this.inlineFwdChain;
            },

            refreshForwardedChainHeaders(editorEl) {
                if (!editorEl) return;
                const hist = editorEl.querySelector('.pm-fwd-history');
                if (!hist) return;
                const remaining = [...hist.querySelectorAll(':scope > .pm-fwd-item')];
                if (remaining.length === 0) {
                    hist.style.display = 'none';
                    return;
                }
                hist.style.display = '';
                remaining.forEach((itemEl, idx) => {
                    itemEl.style.marginTop = idx === 0 ? '8px' : '14px';
                    const headingEl = itemEl.querySelector('[data-pm-fwd-heading]');
                    if (headingEl) {
                        const sender = itemEl.getAttribute('data-pm-fwd-sender') || 'Sender';
                        headingEl.textContent = idx === 0
                            ? '---------- Forwarded message ---------'
                            : `---------- Reply from ${sender} ---------`;
                    }
                });
            },

            syncFwdAttachmentsAfterChainChange(editorId) {
                const chain = this.getFwdChainStateForEditor(editorId);
                if (!chain) return;
                const keptAttKeys = new Set();
                const allChainAttKeys = new Set();
                chain.items.forEach(it => {
                    (it.attachments || []).forEach(a => {
                        const key = `${a.messageId || ''}::${a.attachmentId || ''}::${a.name || ''}`;
                        allChainAttKeys.add(key);
                        if (!chain.removedIds.has(it.id)) keptAttKeys.add(key);
                    });
                });
                if (editorId === 'inlineReplyEditor') {
                    this.inlineFwdAtts = this.inlineFwdAtts.filter(a => {
                        const key = `${a.messageId || ''}::${a.attachmentId || ''}::${a.name || ''}`;
                        return !allChainAttKeys.has(key) || keptAttKeys.has(key);
                    });
                    // Re-add any restored message attachments not currently in inlineFwdAtts
                    const existingKeys = new Set(this.inlineFwdAtts.map(a => `${a.messageId || ''}::${a.attachmentId || ''}::${a.name || ''}`));
                    chain.items.forEach(it => {
                        if (!chain.removedIds.has(it.id)) {
                            (it.attachments || []).forEach(a => {
                                const key = `${a.messageId || ''}::${a.attachmentId || ''}::${a.name || ''}`;
                                if (!existingKeys.has(key)) {
                                    existingKeys.add(key);
                                    this.inlineFwdAtts.push(a);
                                }
                            });
                        }
                    });
                    this.renderInlineFwdAtts();
                } else if (editorId === 'composeEditor') {
                    this.composeAtts = this.composeAtts.filter(a => {
                        const key = `${a.messageId || ''}::${a.attachmentId || ''}::${a.name || ''}`;
                        return !allChainAttKeys.has(key) || keptAttKeys.has(key);
                    });
                    const existingCompKeys = new Set(this.composeAtts.map(a => `${a.messageId || ''}::${a.attachmentId || ''}::${a.name || ''}`));
                    chain.items.forEach(it => {
                        if (!chain.removedIds.has(it.id)) {
                            (it.attachments || []).forEach(a => {
                                const key = `${a.messageId || ''}::${a.attachmentId || ''}::${a.name || ''}`;
                                if (!existingCompKeys.has(key)) {
                                    existingCompKeys.add(key);
                                    this.composeAtts.push(a);
                                }
                            });
                        }
                    });
                    this.renderCompAtts();
                }
            },

            removeForwardedChainMessage(editorId, msgId) {
                const ed = document.getElementById(editorId);
                if (!ed || !msgId) return;
                const chain = this.getFwdChainStateForEditor(editorId);
                const itemEl = ed.querySelector(`.pm-fwd-item[data-pm-fwd-id="${CSS.escape(msgId)}"]`);
                if (itemEl) {
                    if (chain) {
                        chain.cachedHtml[msgId] = itemEl.outerHTML;
                        chain.removedIds.add(msgId);
                    }
                    itemEl.remove();
                } else if (chain) {
                    chain.removedIds.add(msgId);
                }
                this.refreshForwardedChainHeaders(ed);
                this.syncFwdAttachmentsAfterChainChange(editorId);
                this.renderForwardChainBar(editorId);
                this.syncEditorContentBuffer(editorId);
                this.toast('Removed reply from forwarded chain');
            },

            restoreForwardedChainMessage(editorId, msgId) {
                const ed = document.getElementById(editorId);
                const chain = this.getFwdChainStateForEditor(editorId);
                if (!ed || !chain || !msgId) return;
                const meta = chain.items.find(it => it.id === msgId);
                const html = chain.cachedHtml[msgId];
                if (!meta || !html) return;

                let hist = ed.querySelector('.pm-fwd-history');
                if (!hist) {
                    hist = document.createElement('div');
                    hist.className = 'pm-fwd-history';
                    hist.style.marginTop = '16px';
                    ed.appendChild(hist);
                }
                hist.style.display = '';

                if (!hist.querySelector(`.pm-fwd-item[data-pm-fwd-id="${CSS.escape(msgId)}"]`)) {
                    const temp = document.createElement('div');
                    temp.innerHTML = html.trim();
                    const newNode = temp.firstElementChild;
                    if (newNode) {
                        const nextSiblingNode = [...hist.querySelectorAll(':scope > .pm-fwd-item')].find(el => {
                            const ord = Number(el.getAttribute('data-pm-fwd-order') || 0);
                            return ord > meta.order;
                        });
                        if (nextSiblingNode) hist.insertBefore(newNode, nextSiblingNode);
                        else hist.appendChild(newNode);
                    }
                }

                chain.removedIds.delete(msgId);
                this.refreshForwardedChainHeaders(ed);
                this.syncFwdAttachmentsAfterChainChange(editorId);
                this.renderForwardChainBar(editorId);
                this.syncEditorContentBuffer(editorId);
                this.toast(`Restored reply from ${meta.sender}`);
            },

            restoreAllForwardedChainMessages(editorId) {
                const chain = this.getFwdChainStateForEditor(editorId);
                if (!chain) return;
                [...chain.removedIds].forEach(mid => this.restoreForwardedChainMessage(editorId, mid));
            },

            removeNestedQuoteBlock(editorId, btnEl) {
                const ed = document.getElementById(editorId);
                const quoteWrap = btnEl?.closest?.('.pm-fwd-nested-quote, .gmail_quote, blockquote');
                if (!ed || !quoteWrap || !ed.contains(quoteWrap)) return;
                const prev = quoteWrap.previousElementSibling;
                if (prev && /wrote:\s*$/i.test((prev.textContent || '').trim()) && (prev.textContent || '').length < 220) {
                    prev.remove();
                }
                quoteWrap.remove();
                this.syncEditorContentBuffer(editorId);
                this.toast('Removed quoted reply from forward');
            },

            renderForwardChainBar(editorId) {
                const isComp = editorId === 'composeEditor';
                const barEl = document.getElementById(isComp ? 'compFwdChainBar' : 'inlineFwdChainBar');
                const chain = this.getFwdChainStateForEditor(editorId);
                if (!barEl) return;

                if (!chain || !chain.items?.length || (chain.items.length <= 1 && chain.removedIds.size === 0)) {
                    barEl.innerHTML = '';
                    barEl.classList.add('hidden');
                    return;
                }

                const ed = document.getElementById(editorId);
                // Reconcile removedIds in case user deleted a block manually with Backspace
                if (ed) {
                    chain.items.forEach(it => {
                        const present = Boolean(ed.querySelector(`.pm-fwd-item[data-pm-fwd-id="${CSS.escape(it.id)}"]`));
                        if (!present && chain.cachedHtml[it.id]) chain.removedIds.add(it.id);
                    });
                }

                const keptCount = chain.items.filter(it => !chain.removedIds.has(it.id)).length;
                const hasRemoved = chain.removedIds.size > 0;

                const pillsHtml = chain.items.map((it, idx) => {
                    const removed = chain.removedIds.has(it.id);
                    const shortSender = (it.sender || '').split('@')[0].slice(0, 18);
                    if (removed) {
                        return `
                            <button type="button" onclick="app.restoreForwardedChainMessage('${editorId}', '${esc(it.id)}')" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 hover:bg-emerald-50 dark:bg-slate-800 dark:hover:bg-emerald-500/15 border border-dashed border-slate-300 dark:border-slate-700 text-[11px] text-slate-400 hover:text-emerald-700 dark:hover:text-emerald-300 transition-colors" title="Removed from forward — click to restore">
                                <span class="line-through">#${idx + 1} ${esc(shortSender)}</span>
                                <i class="ph-bold ph-arrow-counter-clockwise text-[10px] text-emerald-600 dark:text-emerald-400"></i>
                            </button>
                        `;
                    }
                    return `
                        <span class="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full bg-indigo-50/80 dark:bg-emerald-500/15 border border-indigo-200/80 dark:border-emerald-500/30 text-[11px] font-medium text-brand-700 dark:text-emerald-300">
                            <span>#${idx + 1} ${esc(shortSender)}</span>
                            <button type="button" onclick="app.removeForwardedChainMessage('${editorId}', '${esc(it.id)}')" class="w-4 h-4 rounded-full hover:bg-rose-500 hover:text-white text-slate-400 inline-flex items-center justify-center transition-colors" title="Cross out this reply from forward">
                                <i class="ph-bold ph-x text-[9px]"></i>
                            </button>
                        </span>
                    `;
                }).join('');

                barEl.innerHTML = `
                    <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span class="font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1 mr-0.5">
                            <i class="ph-bold ph-git-commit text-brand-600 dark:text-brand-400"></i>
                            <span>Chain (${keptCount}/${chain.items.length}):</span>
                        </span>
                        ${pillsHtml}
                        ${hasRemoved ? `<button type="button" onclick="app.restoreAllForwardedChainMessages('${editorId}')" class="ml-auto text-[11px] font-semibold text-brand-600 dark:text-brand-400 hover:underline">Restore all</button>` : ''}
                    </div>
                `;
                barEl.classList.remove('hidden');
            },

            setReplyMode(mode) {
                this.replyMode = mode;
                document.querySelectorAll('.rm-btn').forEach(b => {
                    const on = b.dataset.rm === mode;
                    b.className = on
                        ? 'rm-btn px-2.5 py-1 rounded-lg font-semibold bg-brand-600 text-white inline-flex items-center gap-1'
                        : 'rm-btn px-2.5 py-1 rounded-lg font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700 inline-flex items-center gap-1';
                });

                const t = this.threads.find(x => x.compositeKey === this.activeKey) || this.threadCache.get(this.activeKey);
                if (!t) return;
                const targetMsg = this.getInlineTargetMessage(t);
                const isMsgScoped = this.inlineReplyState?.scope === 'msg' && Boolean(targetMsg?.id);
                const fwdFields = document.getElementById('inlineFwdFields');
                const ed = document.getElementById('inlineReplyEditor');
                const sendLbl = document.getElementById('inlineSendLabel');
                const targetHint = document.getElementById('inlineReplyTargetHint');
                document.getElementById('inlineFromHint').textContent = `From: ${t.accountEmail}`;

                if (mode === 'forward') {
                    fwdFields.classList.remove('hidden');
                    sendLbl.textContent = isMsgScoped ? 'Forward Message' : 'Forward Conversation';
                    if (targetHint) targetHint.textContent = isMsgScoped ? `Forwarding message from ${targetMsg.senderName || targetMsg.senderEmail}` : 'Forwarding conversation';
                    ed.innerHTML = this.buildForwardedThreadHtml(t, isMsgScoped ? targetMsg : null);
                    this.inlineFwdAtts = [];
                    this.syncFwdAttachmentsAfterChainChange('inlineReplyEditor');
                    this.inlineFwdAtts = this.inlineFwdAtts.map(a => ({ ...a, sourceAccountEmail: a.sourceAccountEmail || t.accountEmail }));
                    this.renderInlineFwdAtts();
                    this.renderForwardChainBar('inlineReplyEditor');

                    if (!t.fullLoaded || t.schemaV !== 2) {
                        this.fetchThreadSummary(t.accountEmail, t.id, 'full', true).then(fullT => {
                            if (!fullT || this.replyMode !== 'forward' || this.activeKey !== fullT.compositeKey) return;
                            this.replaceThreadEverywhere(fullT);
                            const freshTarget = this.getInlineTargetMessage(fullT);
                            ed.innerHTML = this.buildForwardedThreadHtml(fullT, isMsgScoped ? freshTarget : null);
                            this.inlineFwdAtts = [];
                            this.syncFwdAttachmentsAfterChainChange('inlineReplyEditor');
                            this.inlineFwdAtts = this.inlineFwdAtts.map(a => ({ ...a, sourceAccountEmail: a.sourceAccountEmail || fullT.accountEmail }));
                            this.renderInlineFwdAtts();
                            this.renderForwardChainBar('inlineReplyEditor');
                        }).catch(() => {});
                    }
                } else {
                    fwdFields.classList.add('hidden');
                    this.inlineFwdChain = null;
                    this.renderForwardChainBar('inlineReplyEditor');
                    sendLbl.textContent = mode === 'replyAll' ? 'Send Reply All' : 'Send Reply';
                    const recipPreview = targetMsg.senderEmail === t.accountEmail ? (targetMsg.to || targetMsg.senderEmail) : (targetMsg.senderName || targetMsg.senderEmail || '');
                    if (targetHint) targetHint.textContent = recipPreview ? `To: ${recipPreview}` : '';
                    this.inlineFwdAtts = [];
                    this.renderInlineFwdAtts();
                    if (!ed.innerText.trim() || ed.querySelector('.pm-fwd-history')) {
                        ed.innerHTML = `<p><br></p>${this.getSignatureBlockHtml(t.accountEmail, 'reply')}`;
                    }
                }
                this.updateInlineSigButtonLabel();
            },

            attachInlineFiles(event) {
                const files = Array.from(event.target.files || []);
                files.forEach(f => {
                    const r = new FileReader();
                    r.onload = () => {
                        const b64 = String(r.result).split(',')[1] || '';
                        const kb = Math.max(1, Math.round(f.size / 1024));
                        this.inlineAtts.push({
                            name: f.name,
                            size: kb > 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`,
                            mimeType: f.type || 'application/octet-stream',
                            base64Data: b64
                        });
                        this.renderInlineFwdAtts();
                    };
                    r.readAsDataURL(f);
                });
                event.target.value = '';
            },

            renderInlineFwdAtts() {
                const combined = [
                    ...this.inlineFwdAtts.map((a, i) => ({ a, kind: 'fwd', idx: i })),
                    ...this.inlineAtts.map((a, i) => ({ a, kind: 'new', idx: i }))
                ];
                document.getElementById('inlineFwdAtts').innerHTML = combined.map(({ a, kind, idx }) => `
                    <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
                        <i class="ph ph-paperclip text-brand-600"></i>
                        <button type="button" onclick="app.previewDraftAttachment('${kind}', ${idx})" class="truncate max-w-[170px] font-medium hover:underline text-left" title="Click to preview attachment">${esc(a.name)}</button>
                        <span class="text-[10px] text-slate-400">(${esc(a.size || '')})</span>
                        <button type="button" onclick="app.previewDraftAttachment('${kind}', ${idx})" class="px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-semibold" title="Show in separate window">Show</button>
                        <button type="button" onclick="${kind === 'fwd' ? `app.inlineFwdAtts.splice(${idx},1)` : `app.inlineAtts.splice(${idx},1)`};app.renderInlineFwdAtts()" class="text-slate-400 hover:text-rose-500 ml-0.5" title="Remove"><i class="ph-bold ph-x text-[10px]"></i></button>
                    </span>
                `).join('');
            },

            decodeBase64SafeToBytes(rawB64) {
                const clean = String(rawB64 || '').replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/=]/g, '');
                if (!clean) return new Uint8Array(0);
                const stripped = clean.replace(/=+$/, '');
                const padLen = (4 - (stripped.length % 4)) % 4;
                const padded = stripped + '='.repeat(padLen);
                const bin = atob(padded);
                const bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                return bytes;
            },

            bytesToDataUri(bytes, mimeType = 'application/octet-stream') {
                let bin = '';
                const chunk = 0x8000;
                for (let i = 0; i < bytes.length; i += chunk) {
                    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
                }
                return `data:${mimeType};base64,${btoa(bin)}`;
            },

            async hydrateAttachmentBase64(email, att) {
                if (!att) return null;
                const normalizeB64 = (s) => {
                    const clean = String(s || '').replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/=]/g, '');
                    if (!clean) return '';
                    const stripped = clean.replace(/=+$/, '');
                    const padLen = (4 - (stripped.length % 4)) % 4;
                    return stripped + '='.repeat(padLen);
                };
                if (att.base64Data) return { ...att, base64Data: normalizeB64(att.base64Data) };
                if (att.inlineData) return { ...att, base64Data: normalizeB64(att.inlineData) };
                const ownerEmail = att.sourceAccountEmail || email;
                if (att.attachmentId && att.messageId && ownerEmail) {
                    const d = await this.gmailReq(ownerEmail, `/messages/${att.messageId}/attachments/${att.attachmentId}`);
                    return { ...att, sourceAccountEmail: ownerEmail, base64Data: normalizeB64(d?.data || '') };
                }
                if (att.rfc822Part) {
                    // Hydrate any nested sub-parts inside message/rfc822 that store their payload behind an attachmentId
                    if (att.messageId && ownerEmail) {
                        const subRequests = [];
                        const collectMissing = (node) => {
                            if (!node) return;
                            if (node.body?.attachmentId && !node.body?.data) subRequests.push(node);
                            if (node.parts?.length) node.parts.forEach(collectMissing);
                        };
                        collectMissing(att.rfc822Part);
                        if (subRequests.length) {
                            await Promise.all(subRequests.map(async (node) => {
                                try {
                                    const d = await this.gmailReq(ownerEmail, `/messages/${att.messageId}/attachments/${node.body.attachmentId}`);
                                    if (d?.data) node.body.data = d.data;
                                } catch (_) {}
                            }));
                        }
                    }
                    const rawEml = serializeGmailMimePartToEml(att.rfc822Part);
                    const b64 = normalizeB64(b64EncodeUtf8(rawEml));
                    return { ...att, sourceAccountEmail: ownerEmail, base64Data: b64 };
                }
                return att;
            },

            getAttachmentIconMeta(filename = '', mimeType = '') {
                const ext = (String(filename || '').split('.').pop() || '').toLowerCase();
                const m = String(mimeType || '').toLowerCase();
                if (ext === 'eml' || m === 'message/rfc822') return { icon: 'ph-envelope-open', color: 'text-indigo-600 dark:text-indigo-400', bg: 'bg-indigo-50 dark:bg-indigo-500/15', label: 'EML Mail' };
                if (ext === 'pdf' || m === 'application/pdf') return { icon: 'ph-file-pdf', color: 'text-rose-600 dark:text-rose-400', bg: 'bg-rose-50 dark:bg-rose-500/15', label: 'PDF' };
                if (['doc', 'docx', 'rtf', 'odt'].includes(ext) || m.includes('word')) return { icon: 'ph-file-doc', color: 'text-sky-600 dark:text-sky-400', bg: 'bg-sky-50 dark:bg-sky-500/15', label: 'Word' };
                if (['xls', 'xlsx', 'csv', 'tsv', 'ods'].includes(ext) || m.includes('spreadsheet') || m.includes('excel') || m.includes('csv')) return { icon: 'ph-file-xls', color: 'text-emerald-600 dark:text-emerald-400', bg: 'bg-emerald-50 dark:bg-emerald-500/15', label: 'Spreadsheet' };
                if (['ppt', 'pptx', 'odp'].includes(ext) || m.includes('presentation')) return { icon: 'ph-file-ppt', color: 'text-amber-600 dark:text-amber-400', bg: 'bg-amber-50 dark:bg-amber-500/15', label: 'Slides' };
                if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico'].includes(ext) || m.startsWith('image/')) return { icon: 'ph-file-image', color: 'text-purple-600 dark:text-purple-400', bg: 'bg-purple-50 dark:bg-purple-500/15', label: 'Image' };
                if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext) || m.includes('zip') || m.includes('compressed')) return { icon: 'ph-file-zip', color: 'text-amber-700 dark:text-amber-300', bg: 'bg-amber-50 dark:bg-amber-500/15', label: 'Archive' };
                if (['mp4', 'webm', 'mov', 'avi', 'mkv'].includes(ext) || m.startsWith('video/')) return { icon: 'ph-file-video', color: 'text-indigo-600 dark:text-indigo-400', bg: 'bg-indigo-50 dark:bg-indigo-500/15', label: 'Video' };
                if (['mp3', 'wav', 'ogg', 'm4a', 'flac'].includes(ext) || m.startsWith('audio/')) return { icon: 'ph-file-audio', color: 'text-pink-600 dark:text-pink-400', bg: 'bg-pink-50 dark:bg-pink-500/15', label: 'Audio' };
                if (['json', 'xml', 'html', 'htm', 'js', 'ts', 'py', 'sql', 'css', 'yaml', 'yml', 'sh'].includes(ext)) return { icon: 'ph-file-code', color: 'text-slate-700 dark:text-slate-200', bg: 'bg-slate-200/70 dark:bg-slate-700', label: ext.toUpperCase() };
                return { icon: 'ph-file-text', color: 'text-brand-600 dark:text-emerald-400', bg: 'bg-brand-50 dark:bg-emerald-500/15', label: (ext && ext.length <= 5) ? ext.toUpperCase() : 'Document' };
            },

            inferViewableMime(att) {
                const rawMime = String(att.mimeType || '').toLowerCase().trim();
                const ext = (String(att.name || '').split('.').pop() || '').toLowerCase();
                const map = {
                    pdf: 'application/pdf',
                    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                    doc: 'application/msword',
                    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                    xls: 'application/vnd.ms-excel',
                    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
                    ppt: 'application/vnd.ms-powerpoint',
                    png: 'image/png',
                    jpg: 'image/jpeg',
                    jpeg: 'image/jpeg',
                    gif: 'image/gif',
                    webp: 'image/webp',
                    svg: 'image/svg+xml',
                    bmp: 'image/bmp',
                    avif: 'image/avif',
                    ico: 'image/x-icon',
                    txt: 'text/plain;charset=utf-8',
                    log: 'text/plain;charset=utf-8',
                    md: 'text/plain;charset=utf-8',
                    csv: 'text/csv;charset=utf-8',
                    tsv: 'text/tab-separated-values;charset=utf-8',
                    json: 'application/json;charset=utf-8',
                    xml: 'text/xml;charset=utf-8',
                    eml: 'message/rfc822',
                    html: 'text/html;charset=utf-8',
                    htm: 'text/html;charset=utf-8',
                    js: 'text/plain;charset=utf-8',
                    py: 'text/plain;charset=utf-8',
                    sql: 'text/plain;charset=utf-8',
                    mp4: 'video/mp4',
                    webm: 'video/webm',
                    mp3: 'audio/mpeg',
                    wav: 'audio/wav',
                    ogg: 'audio/ogg'
                };
                if (rawMime && rawMime !== 'application/octet-stream') return rawMime;
                return map[ext] || rawMime || 'application/octet-stream';
            },

            async previewDraftAttachment(sourceKind, idx) {
                let att = null;
                let accountEmail = this.accounts[0]?.email || '';
                if (sourceKind === 'compose') {
                    att = this.composeAtts[idx];
                    accountEmail = document.getElementById('compFrom')?.value || accountEmail;
                } else if (sourceKind === 'fwd') {
                    att = this.inlineFwdAtts[idx];
                    accountEmail = this.getActiveThreadAccountEmail() || accountEmail;
                } else {
                    att = this.inlineAtts[idx];
                    accountEmail = this.getActiveThreadAccountEmail() || accountEmail;
                }
                if (!att) return;
                await this.openDocumentViewerForAtt(accountEmail, att);
            },

            async viewAttachment(compositeKey, msgId, attIdx) {
                const t = this.threads.find(x => x.compositeKey === compositeKey) || this.threadCache.get(compositeKey);
                const msg = t?.messages.find(m => m.id === msgId);
                const att = msg?.attachments?.[attIdx];
                if (!t || !att) return;
                await this.openDocumentViewerForAtt(t.accountEmail, att);
            },

            getInlineBodyChipExportCss() {
                return `
        .pm-inline-body-chip, .gmail_chip, .gmail_drive_chip {
            display: inline-flex !important;
            align-items: center !important;
            gap: 8px !important;
            width: auto !important;
            max-width: 100% !important;
            height: auto !important;
            min-height: 36px !important;
            max-height: none !important;
            padding: 7px 13px !important;
            margin: 5px 6px 6px 0 !important;
            border-radius: 10px !important;
            background-color: #f1f5f9 !important;
            border: 1px solid #cbd5e1 !important;
            color: #0f172a !important;
            line-height: 1.4 !important;
            vertical-align: middle !important;
            overflow: visible !important;
            box-sizing: border-box !important;
        }
        .pm-inline-body-chip a, .gmail_chip a, .gmail_drive_chip a {
            display: inline-flex !important;
            align-items: center !important;
            gap: 8px !important;
            width: auto !important;
            max-width: 100% !important;
            height: auto !important;
            max-height: none !important;
            line-height: 1.4 !important;
            text-decoration: none !important;
            font-weight: 600 !important;
            font-size: 12.5px !important;
            color: #1e293b !important;
            white-space: normal !important;
            word-break: break-word !important;
            overflow: visible !important;
        }
        .pm-inline-body-chip a:hover, .gmail_chip a:hover, .gmail_drive_chip a:hover {
            text-decoration: underline !important;
            color: #2563eb !important;
        }
        .pm-inline-body-chip span, .gmail_chip span, .gmail_drive_chip span {
            color: #1e293b !important;
            height: auto !important;
            max-height: none !important;
            line-height: 1.4 !important;
            white-space: normal !important;
            overflow: visible !important;
        }
        .pm-inline-body-chip img, .gmail_chip img, .gmail_drive_chip img {
            width: 16px !important;
            height: 16px !important;
            min-width: 16px !important;
            max-height: 16px !important;
            margin: 0 !important;
            padding: 0 !important;
            border: 0 !important;
            flex-shrink: 0 !important;
            vertical-align: middle !important;
        }`;
            },

            prepareHtmlAttachmentForViewer(rawHtml) {
                if (!rawHtml) return '<!DOCTYPE html><html><body><p>(Empty HTML document)</p></body></html>';
                try {
                    const docP = new DOMParser().parseFromString(rawHtml, 'text/html');
                    docP.querySelectorAll('script, object, embed, base').forEach(e => e.remove());
                    normalizeInlineBodyAttachmentChips(docP.body, { applyLightPaperInline: true });
                    const extraStyle = docP.createElement('style');
                    extraStyle.textContent = `
                        html, body { background: #ffffff; color: #0f172a; margin: 0; font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; }
                        ${this.getInlineBodyChipExportCss()}
                    `;
                    (docP.head || docP.documentElement).appendChild(extraStyle);
                    return '<!DOCTYPE html>\n' + docP.documentElement.outerHTML;
                } catch (_) {
                    return rawHtml;
                }
            },

            decodeRfc2047MimeWords(str) {
                return String(str || '').replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_, cs, enc, txt) => {
                    try {
                        if (enc.toUpperCase() === 'B') {
                            const bytes = this.decodeBase64SafeToBytes(txt);
                            return new TextDecoder(cs || 'utf-8').decode(bytes);
                        }
                        const q = txt.replace(/_/g, ' ');
                        const out = [];
                        for (let i = 0; i < q.length; i++) {
                            if (q[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(q.slice(i + 1, i + 3))) {
                                out.push(parseInt(q.slice(i + 1, i + 3), 16));
                                i += 2;
                            } else {
                                out.push(q.charCodeAt(i) & 0xff);
                            }
                        }
                        return new TextDecoder(cs || 'utf-8').decode(new Uint8Array(out));
                    } catch (_) {
                        return txt;
                    }
                });
            },

            parseRawEmlForViewer(rawEml, fallbackName = 'Attached_Email.eml') {
                const cidDataUris = {};
                const files = [];
                const htmlParts = [];
                const plainParts = [];

                const decodePartBody = (rawBody, cte, charset) => {
                    const mode = String(cte || '').trim().toLowerCase();
                    try {
                        if (mode === 'base64') {
                            const bytes = this.decodeBase64SafeToBytes(rawBody);
                            return { bytes, text: new TextDecoder(charset || 'utf-8').decode(bytes) };
                        }
                        if (mode === 'quoted-printable') {
                            const soft = rawBody.replace(/=\r?\n/g, '');
                            const out = [];
                            for (let i = 0; i < soft.length; i++) {
                                if (soft[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(soft.slice(i + 1, i + 3))) {
                                    out.push(parseInt(soft.slice(i + 1, i + 3), 16));
                                    i += 2;
                                } else {
                                    out.push(soft.charCodeAt(i) & 0xff);
                                }
                            }
                            const bytes = new Uint8Array(out);
                            return { bytes, text: new TextDecoder(charset || 'utf-8').decode(bytes) };
                        }
                    } catch (_) {}
                    const bytes = new TextEncoder().encode(rawBody);
                    return { bytes, text: rawBody };
                };

                const splitHdrBody = (raw) => {
                    const m = raw.match(/\r?\n\r?\n/);
                    if (!m) return { hdrStr: raw, bodyStr: '' };
                    return { hdrStr: raw.slice(0, m.index), bodyStr: raw.slice(m.index + m[0].length) };
                };

                const parseHeaders = (hdrStr) => {
                    const unfolded = hdrStr.replace(/\r?\n[ \t]+/g, ' ');
                    const map = {};
                    unfolded.split(/\r?\n/).forEach(line => {
                        const idx = line.indexOf(':');
                        if (idx > 0) {
                            const k = line.slice(0, idx).trim().toLowerCase();
                            const v = line.slice(idx + 1).trim();
                            map[k] = map[k] ? `${map[k]}, ${v}` : v;
                        }
                    });
                    return map;
                };

                const walkEntity = (rawEntity, isTop) => {
                    const { hdrStr, bodyStr } = splitHdrBody(rawEntity);
                    const h = parseHeaders(hdrStr);
                    const ct = h['content-type'] || (isTop ? 'text/plain; charset=utf-8' : 'text/plain');
                    const ctMime = ct.split(';')[0].trim().toLowerCase();
                    const cte = h['content-transfer-encoding'] || '';
                    const disp = (h['content-disposition'] || '').toLowerCase();
                    const cid = (h['content-id'] || '').replace(/^<|>$/g, '').trim();
                    const csMatch = ct.match(/charset=["']?([^"';\s]+)/i);
                    const charset = csMatch ? csMatch[1] : 'utf-8';
                    const fnMatch = (h['content-disposition'] || '').match(/filename\*?=(?:"([^"]+)"|([^;\r\n]+))/i)
                        || ct.match(/name=(?:"([^"]+)"|([^;\r\n]+))/i);
                    const rawFn = fnMatch ? (fnMatch[1] || fnMatch[2] || '').trim().replace(/^"+|"+$/g, '') : '';
                    const fname = rawFn ? this.decodeRfc2047MimeWords(decodeURIComponent(rawFn.replace(/^UTF-8''/i, ''))) : '';

                    if (ctMime.startsWith('multipart/')) {
                        const bMatch = ct.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
                        const bnd = bMatch ? (bMatch[1] || bMatch[2]) : '';
                        if (bnd) {
                            const parts = bodyStr.split(`--${bnd}`);
                            for (let i = 1; i < parts.length; i++) {
                                const seg = parts[i];
                                if (seg.startsWith('--')) break;
                                const trimmed = seg.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
                                if (trimmed) walkEntity(trimmed, false);
                            }
                        }
                        return h;
                    }

                    const decoded = decodePartBody(bodyStr, cte, charset);
                    if (cid && ctMime.startsWith('image/')) {
                        const uri = this.bytesToDataUri(decoded.bytes, ctMime);
                        cidDataUris[cid] = uri;
                        cidDataUris[cid.toLowerCase()] = uri;
                        cidDataUris[cid.split('@')[0]] = uri;
                    }
                    if (disp.startsWith('attachment') || (fname && !cid && !ctMime.startsWith('text/'))) {
                        files.push({
                            name: fname || 'attachment',
                            mime: ctMime || 'application/octet-stream',
                            sizeKb: Math.max(1, Math.round(decoded.bytes.length / 1024)),
                            bytes: decoded.bytes
                        });
                    } else if (ctMime === 'text/html') {
                        htmlParts.push(decoded.text);
                    } else if (ctMime === 'text/plain') {
                        plainParts.push(decoded.text);
                    }
                    return h;
                };

                const topHeaders = walkEntity(String(rawEml || ''), true) || {};
                let bodyHtml = htmlParts.length
                    ? htmlParts.join('<hr style="border:0;border-top:1px solid #e2e8f0;margin:16px 0;">')
                    : `<div style="white-space:pre-wrap;font-family:inherit;">${esc(plainParts.join('\n\n') || '(No content)')}</div>`;

                bodyHtml = bodyHtml.replace(/cid:([^"'\s)>]+)/gi, (full, key) => {
                    const k = key.replace(/^<|>$/g, '').trim();
                    return cidDataUris[k] || cidDataUris[k.toLowerCase()] || cidDataUris[k.split('@')[0]] || full;
                });

                try {
                    const cleanDoc = new DOMParser().parseFromString(bodyHtml, 'text/html');
                    cleanDoc.querySelectorAll('script, iframe, object, embed, base').forEach(e => e.remove());
                    normalizeInlineBodyAttachmentChips(cleanDoc.body, { applyLightPaperInline: true });
                    bodyHtml = cleanDoc.body.innerHTML;
                } catch (_) {}

                return {
                    subject: this.decodeRfc2047MimeWords(topHeaders['subject'] || String(fallbackName || '').replace(/\.eml$/i, '') || '(No Subject)'),
                    from: this.decodeRfc2047MimeWords(topHeaders['from'] || ''),
                    to: this.decodeRfc2047MimeWords(topHeaders['to'] || ''),
                    cc: this.decodeRfc2047MimeWords(topHeaders['cc'] || ''),
                    date: this.decodeRfc2047MimeWords(topHeaders['date'] || ''),
                    cleanBodyHtml: bodyHtml,
                    files
                };
            },

            async openDocumentViewerForAtt(accountEmail, att) {
                const viewerWin = window.open('', '_blank', 'width=1080,height=780,menubar=yes,toolbar=yes,location=no,resizable=yes,scrollbars=yes');
                if (!viewerWin) {
                    this.toast('Please allow popups for PureMail to view documents in a separate window');
                    return;
                }

                viewerWin.document.open();
                viewerWin.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Loading ${esc(att.name)}…</title><style>body{margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:#000000;color:#f5f5f5;font-family:Inter,system-ui,-apple-system,sans-serif;font-size:14px;}.spin{width:30px;height:30px;border:3px solid #262626;border-top-color:#10b981;border-radius:50%;animation:sp .75s linear infinite;}@keyframes sp{to{transform:rotate(360deg);}}</style></head><body><div class="spin"></div><div>Loading <strong>${esc(att.name)}</strong> ${att.size ? `(${esc(att.size)})` : ''}…</div></body></html>`);
                viewerWin.document.close();

                try {
                    const fullAtt = await this.hydrateAttachmentBase64(accountEmail, att);
                    const bytes = this.decodeBase64SafeToBytes(fullAtt?.base64Data || '');

                    const mime = this.inferViewableMime(att);
                    const ext = (String(att.name || '').split('.').pop() || '').toLowerCase();

                    const isPdf = ext === 'pdf' || mime === 'application/pdf';
                    const isDocx = ext === 'docx' || mime.includes('officedocument.wordprocessingml');
                    const isSheet = ['xlsx', 'xls', 'csv', 'tsv', 'ods'].includes(ext) || mime.includes('spreadsheet') || mime.includes('excel') || mime.startsWith('text/csv');
                    const isImage = mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico'].includes(ext);
                    const isAudio = mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a'].includes(ext);
                    const isVideo = mime.startsWith('video/') || ['mp4', 'webm', 'mov'].includes(ext);
                    const isEml = ext === 'eml' || mime === 'message/rfc822';
                    const isHtmlDoc = !isEml && (ext === 'html' || ext === 'htm' || mime.startsWith('text/html'));
                    const isTextLike = !isSheet && (isEml || isHtmlDoc || mime.startsWith('text/') || mime.includes('json') || mime.includes('xml') || ['txt', 'log', 'md', 'json', 'xml', 'js', 'ts', 'py', 'sql', 'css', 'yaml', 'yml'].includes(ext));

                    let textDecoded = '';
                    if (isTextLike) {
                        try {
                            textDecoded = new TextDecoder('utf-8').decode(bytes);
                            if (ext === 'json' || mime.includes('json')) {
                                textDecoded = JSON.stringify(JSON.parse(textDecoded), null, 2);
                            }
                        } catch (_) {}
                    }

                    const emlModel = isEml ? this.parseRawEmlForViewer(textDecoded, att.name) : null;
                    const preparedHtmlDoc = isHtmlDoc ? this.prepareHtmlAttachmentForViewer(textDecoded) : '';

                    let downloadName = att.name || 'document';
                    if (isEml && !/\.eml$/i.test(downloadName)) downloadName += '.eml';

                    const attPayload = {
                        name: downloadName,
                        size: att.size || `${Math.max(1, Math.round(bytes.length / 1024))} KB`,
                        mime,
                        ext,
                        bytes,
                        isPdf,
                        isDocx,
                        isSheet,
                        isImage,
                        isAudio,
                        isVideo,
                        isEml,
                        isHtmlDoc,
                        isTextLike,
                        textDecoded,
                        emlModel,
                        preparedHtmlDoc
                    };

                    const safeTitle = esc(downloadName);
                    const safeMeta = esc([attPayload.size, ext ? ext.toUpperCase() : mime].filter(Boolean).join(' • '));
                    const chipCss = this.getInlineBodyChipExportCss();

                    viewerWin.document.open();
                    viewerWin.document.write(`<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <title>${safeTitle} — PureMail Viewer</title>
    ${isDocx ? '<script src="https://unpkg.com/mammoth@1.8.0/mammoth.browser.min.js"><\/script>' : ''}
    ${isSheet ? '<script src="https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js"><\/script>' : ''}
    <style>
        * { box-sizing: border-box; }
        body { margin: 0; height: 100vh; display: flex; flex-direction: column; font-family: Inter, system-ui, -apple-system, sans-serif; background: #000000; color: #f5f5f5; overflow: hidden; }
        .topbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 18px; background: #0d0d0d; border-bottom: 1px solid #262626; flex-shrink: 0; flex-wrap: wrap; }
        .file-info { min-width: 0; flex: 1; }
        .file-title { font-weight: 700; font-size: 14px; color: #ffffff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .file-meta { font-size: 11.5px; color: #a3a3a3; margin-top: 2px; }
        .actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .btn { border: 1px solid #333333; background: #1a1a1a; color: #f5f5f5; padding: 7px 13px; border-radius: 9px; font-size: 12.5px; font-weight: 600; cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; gap: 6px; transition: background 0.15s; }
        .btn:hover { background: #292929; }
        .btn-emerald { background: #059669; border-color: #059669; color: #ffffff; }
        .btn-emerald:hover { background: #047857; }
        .btn-indigo { background: #4f46e5; border-color: #4f46e5; color: #ffffff; }
        .btn-indigo:hover { background: #4338ca; }
        .stage { flex: 1; overflow: auto; position: relative; display: flex; flex-direction: column; }
        .paper-wrap { flex: 1; overflow: auto; padding: 28px 20px; background: #000000; }
        .paper { max-width: 900px; margin: 0 auto; background: #ffffff; color: #0f172a; border-radius: 12px; padding: 34px 42px; box-shadow: 0 20px 50px rgba(0,0,0,0.65); line-height: 1.65; font-size: 14px; overflow-x: auto; word-break: break-word; }
        .paper table { border-collapse: collapse; max-width: 100%; margin: 12px 0; font-size: 13px; }
        .paper th, .paper td { border: 1px solid #cbd5e1; padding: 7px 10px; text-align: left; }
        .paper th { background: #f1f5f9; font-weight: 700; }
        .paper img { max-width: 100%; height: auto; }
        .paper a { color: #2563eb; }
        .sheet-tabs { display: flex; gap: 6px; padding: 8px 16px; background: #0d0d0d; border-bottom: 1px solid #262626; overflow-x: auto; flex-shrink: 0; }
        .sheet-tab { padding: 5px 12px; border-radius: 7px; font-size: 12px; font-weight: 600; cursor: pointer; border: 1px solid #262626; background: #000000; color: #d4d4d4; white-space: nowrap; }
        .sheet-tab.active { background: #059669; border-color: #059669; color: #fff; }
        .sheet-grid-wrap { flex: 1; overflow: auto; background: #ffffff; color: #0f172a; padding: 0; }
        .sheet-grid-wrap table { border-collapse: collapse; min-width: 100%; font-size: 12.5px; }
        .sheet-grid-wrap td, .sheet-grid-wrap th { border: 1px solid #cbd5e1; padding: 6px 10px; white-space: pre-wrap; }
        .sheet-grid-wrap tr:first-child td, .sheet-grid-wrap th { background: #f8fafc; font-weight: 700; position: sticky; top: 0; z-index: 2; }
        pre.code-box { margin: 0; padding: 24px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; line-height: 1.55; color: #ededed; white-space: pre-wrap; word-break: break-word; }
        .img-stage { flex: 1; overflow: auto; display: flex; align-items: center; justify-content: center; padding: 24px; background: #000000; }
        .img-stage img { max-width: 100%; max-height: 100%; object-fit: contain; transition: transform 0.15s ease; border-radius: 6px; box-shadow: 0 12px 40px rgba(0,0,0,0.7); }
        .fallback-box { margin: auto; max-width: 480px; background: #111111; border: 1px solid #262626; border-radius: 18px; padding: 30px; text-align: center; }
        ${chipCss}
        @media print {
            .topbar, .sheet-tabs { display: none !important; }
            body, .stage, .paper-wrap { background: #fff !important; color: #000 !important; height: auto !important; overflow: visible !important; }
            .paper { box-shadow: none !important; padding: 0 !important; max-width: 100% !important; }
        }
    </style>
</head>
<body>
    <div class="topbar">
        <div class="file-info">
            <div class="file-title">${safeTitle}</div>
            <div class="file-meta">${safeMeta}</div>
        </div>
        <div class="actions">
            ${isImage ? `
                <button class="btn" type="button" onclick="zoomImg(-0.25)">−</button>
                <button class="btn" type="button" onclick="resetImg()">100%</button>
                <button class="btn" type="button" onclick="zoomImg(0.25)">+</button>
                <button class="btn" type="button" onclick="rotateImg()">↻ Rotate</button>
            ` : ''}
            ${(isHtmlDoc || isEml) ? `<button class="btn" type="button" id="toggleHtmlBtn" onclick="toggleHtmlRender()">View Raw Source</button>` : ''}
            <button class="btn" type="button" onclick="printDoc()">Print</button>
            <button class="btn btn-emerald" type="button" onclick="openInDefaultPcViewer()" title="Save &amp; open with your PC's default desktop app">Open in Default PC Viewer</button>
            <a class="btn btn-indigo" id="topDownloadLink" href="#" download="${safeTitle}">Download</a>
        </div>
    </div>
    <div id="stage" class="stage"></div>

    <script>
        let activeData = null;
        let localBlobUrl = '';
        let zoom = 1;
        let rot = 0;
        let showingRendered = true;

        function escHtml(s) {
            const d = document.createElement('div');
            d.textContent = s == null ? '' : String(s);
            return d.innerHTML;
        }

        function zoomImg(delta) {
            zoom = Math.max(0.2, Math.min(5, zoom + delta));
            applyImgTransform();
        }
        function resetImg() { zoom = 1; rot = 0; applyImgTransform(); }
        function rotateImg() { rot = (rot + 90) % 360; applyImgTransform(); }
        function applyImgTransform() {
            const el = document.getElementById('previewImgEl');
            if (el) {
                el.style.maxWidth = zoom === 1 ? '100%' : 'none';
                el.style.maxHeight = zoom === 1 ? '100%' : 'none';
                el.style.transform = 'scale(' + zoom + ') rotate(' + rot + 'deg)';
            }
        }

        function printDoc() {
            const frame = document.getElementById('htmlDocFrame');
            if (frame && frame.contentWindow && showingRendered) {
                frame.contentWindow.focus();
                frame.contentWindow.print();
                return;
            }
            window.print();
        }

        async function openInDefaultPcViewer() {
            if (!activeData) return;
            if (window.showSaveFilePicker) {
                try {
                    const extClean = activeData.ext ? '.' + activeData.ext : '';
                    const opts = { suggestedName: activeData.name };
                    if (extClean && extClean.length <= 9) {
                        const baseMime = (activeData.mime || 'application/octet-stream').split(';')[0];
                        opts.types = [{
                            description: (activeData.ext.toUpperCase() + ' File'),
                            accept: { [baseMime]: [extClean] }
                        }];
                    }
                    const handle = await window.showSaveFilePicker(opts);
                    const writable = await handle.createWritable();
                    await writable.write(new Blob([activeData.bytes], { type: activeData.mime }));
                    await writable.close();
                    alert('Saved "' + handle.name + '". Open the saved file to launch it in your default PC app.');
                    return;
                } catch (err) {
                    if (err && err.name === 'AbortError') return;
                }
            }
            const a = document.createElement('a');
            a.href = localBlobUrl;
            a.download = activeData.name;
            document.body.appendChild(a);
            a.click();
            a.remove();
        }

        function renderVisualHtmlOrEml() {
            const stage = document.getElementById('stage');
            if (!stage || !activeData) return;

            if (activeData.isEml && activeData.emlModel) {
                const parsed = activeData.emlModel;
                let attChips = '';
                if (parsed.files && parsed.files.length) {
                    const linksHtml = parsed.files.map(function(f) {
                        const fUrl = URL.createObjectURL(new Blob([f.bytes], { type: f.mime || 'application/octet-stream' }));
                        return '<a href="' + fUrl + '" download="' + escHtml(f.name) + '" style="display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:8px;background:#f1f5f9;border:1px solid #cbd5e1;color:#0f172a;text-decoration:none;font-size:12px;font-weight:600;">📎 ' + escHtml(f.name) + ' <span style="color:#64748b;font-weight:400;">(' + f.sizeKb + ' KB)</span></a>';
                    }).join('');
                    attChips = '<div style="margin-top:18px;padding-top:14px;border-top:1px solid #e2e8f0;display:flex;flex-wrap:wrap;gap:8px;">' + linksHtml + '</div>';
                }
                stage.innerHTML = '<div class="paper-wrap"><div class="paper">' +
                    '<div style="border-bottom:2px solid #e2e8f0;padding-bottom:14px;margin-bottom:18px;">' +
                        '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#4f46e5;margin-bottom:4px;">Attached Email (.EML)</div>' +
                        '<h1 style="margin:0 0 10px 0;font-size:20px;color:#0f172a;line-height:1.35;">' + escHtml(parsed.subject) + '</h1>' +
                        (parsed.from ? '<div style="font-size:12.5px;color:#334155;margin-top:3px;"><strong>From:</strong> ' + escHtml(parsed.from) + '</div>' : '') +
                        (parsed.to ? '<div style="font-size:12.5px;color:#334155;margin-top:2px;"><strong>To:</strong> ' + escHtml(parsed.to) + '</div>' : '') +
                        (parsed.cc ? '<div style="font-size:12.5px;color:#334155;margin-top:2px;"><strong>Cc:</strong> ' + escHtml(parsed.cc) + '</div>' : '') +
                        (parsed.date ? '<div style="font-size:12px;color:#64748b;margin-top:2px;"><strong>Date:</strong> ' + escHtml(parsed.date) + '</div>' : '') +
                    '</div>' +
                    '<div id="emlBodyHost" style="overflow-x:auto;"></div>' +
                    attChips +
                '</div></div>';
                const host = document.getElementById('emlBodyHost');
                if (host) host.innerHTML = parsed.cleanBodyHtml || '';
                return;
            }

            const frame = document.createElement('iframe');
            frame.id = 'htmlDocFrame';
            frame.style.cssText = 'border:0;width:100%;height:100%;background:#ffffff;flex:1;';
            stage.innerHTML = '';
            stage.appendChild(frame);
            frame.srcdoc = activeData.preparedHtmlDoc || activeData.textDecoded || '';
        }

        function toggleHtmlRender() {
            if (!activeData) return;
            showingRendered = !showingRendered;
            const btn = document.getElementById('toggleHtmlBtn');
            if (btn) {
                btn.textContent = showingRendered ? 'View Raw Source' : (activeData.isEml ? 'Formatted Mail' : 'Render Document');
            }
            const stage = document.getElementById('stage');
            if (showingRendered) {
                renderVisualHtmlOrEml();
            } else if (stage) {
                stage.innerHTML = '<pre class="code-box">' + escHtml(activeData.textDecoded) + '</pre>';
            }
        }

        async function renderAttachmentStage(data) {
            activeData = data;
            const stage = document.getElementById('stage');
            if (!stage || !data) return;

            if (!localBlobUrl) {
                const localBlob = new Blob([data.bytes], { type: data.mime || 'application/octet-stream' });
                localBlobUrl = URL.createObjectURL(localBlob);
            }
            const dlLink = document.getElementById('topDownloadLink');
            if (dlLink) {
                dlLink.href = localBlobUrl;
                dlLink.download = data.name || 'attachment';
            }

            if (data.isPdf) {
                stage.innerHTML = '<iframe src="' + localBlobUrl + '" style="width:100%;height:100%;border:0;background:#ffffff;flex:1;"></iframe>';
                window.__pmRendered = true;
                return;
            }
            if (data.isImage) {
                stage.innerHTML = '<div class="img-stage"><img id="previewImgEl" src="' + localBlobUrl + '" alt="' + escHtml(data.name) + '"></div>';
                window.__pmRendered = true;
                return;
            }
            if (data.isVideo) {
                stage.innerHTML = '<div class="img-stage"><video controls autoplay style="max-width:100%;max-height:100%;border-radius:12px;"><source src="' + localBlobUrl + '" type="' + data.mime + '"></video></div>';
                window.__pmRendered = true;
                return;
            }
            if (data.isAudio) {
                stage.innerHTML = '<div class="img-stage"><audio controls autoplay src="' + localBlobUrl + '" style="width:420px;max-width:90vw;"></audio></div>';
                window.__pmRendered = true;
                return;
            }
            if (data.isEml || data.isHtmlDoc) {
                renderVisualHtmlOrEml();
                window.__pmRendered = true;
                return;
            }
            if (data.isDocx) {
                stage.innerHTML = '<div class="paper-wrap"><div class="paper" id="docxPaper">Rendering Word document…</div></div>';
                if (window.mammoth) {
                    try {
                        const ab = data.bytes.buffer.slice(data.bytes.byteOffset, data.bytes.byteOffset + data.bytes.byteLength);
                        const res = await window.mammoth.convertToHtml({ arrayBuffer: ab });
                        const paper = document.getElementById('docxPaper');
                        if (paper) paper.innerHTML = res.value || '<p><em>(Empty Word document)</em></p>';
                        window.__pmRendered = true;
                        return;
                    } catch (e) {}
                } else {
                    return;
                }
            }
            if (data.isSheet) {
                if (window.XLSX) {
                    try {
                        const wb = window.XLSX.read(data.bytes, { type: 'array' });
                        const tabsBar = document.createElement('div');
                        tabsBar.className = 'sheet-tabs';
                        const gridWrap = document.createElement('div');
                        gridWrap.className = 'sheet-grid-wrap';
                        stage.innerHTML = '';
                        stage.appendChild(tabsBar);
                        stage.appendChild(gridWrap);

                        function showSheet(idx) {
                            Array.from(tabsBar.children).forEach(function(b, i) { b.classList.toggle('active', i === idx); });
                            const ws = wb.Sheets[wb.SheetNames[idx]];
                            gridWrap.innerHTML = window.XLSX.utils.sheet_to_html(ws, { editable: false });
                        }
                        wb.SheetNames.forEach(function(sName, idx) {
                            const b = document.createElement('button');
                            b.type = 'button';
                            b.className = 'sheet-tab' + (idx === 0 ? ' active' : '');
                            b.textContent = sName;
                            b.onclick = function() { showSheet(idx); };
                            tabsBar.appendChild(b);
                        });
                        showSheet(0);
                        window.__pmRendered = true;
                        return;
                    } catch (e) {}
                } else {
                    stage.innerHTML = '<div class="paper-wrap"><div class="paper">Loading spreadsheet viewer…</div></div>';
                    return;
                }
            }
            if (data.isTextLike) {
                stage.innerHTML = '<pre class="code-box">' + escHtml(data.textDecoded) + '</pre>';
                window.__pmRendered = true;
                return;
            }

            stage.innerHTML = '<div class="fallback-box">' +
                '<h2 style="margin:0 0 10px;font-size:18px;">Open in Default PC Viewer</h2>' +
                '<p style="margin:0 0 20px;font-size:13px;color:#94a3b8;line-height:1.55;"><strong>' + escHtml(data.name) + '</strong> (' + escHtml(data.size) + ') uses a desktop binary format. Click below to open it with your default PC application or download a copy.</p>' +
                '<div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">' +
                    '<button class="btn btn-emerald" type="button" onclick="openInDefaultPcViewer()">Open in Default PC Viewer</button>' +
                    '<a class="btn btn-indigo" href="' + localBlobUrl + '" download="' + escHtml(data.name) + '">Download File</a>' +
                '</div>' +
            '</div>';
            window.__pmRendered = true;
        }

        window.__pmRenderViewer = renderAttachmentStage;
        window.addEventListener('load', function() {
            if (!window.__pmRendered && window.__pmAttData) {
                renderAttachmentStage(window.__pmAttData);
            }
        });
    <\/script>
</body>
</html>`);
                    viewerWin.document.close();
                    viewerWin.__pmAttData = attPayload;
                    if (typeof viewerWin.__pmRenderViewer === 'function') {
                        viewerWin.__pmRenderViewer(attPayload);
                    }
                } catch (err) {
                    try { viewerWin.close(); } catch (_) {}
                    this.toast(`Preview failed: ${err.message}`);
                }
            },

            async downloadAttachment(compositeKey, msgId, attIdx) {
                const t = this.threads.find(x => x.compositeKey === compositeKey) || this.threadCache.get(compositeKey);
                const msg = t?.messages.find(m => m.id === msgId);
                const att = msg?.attachments?.[attIdx];
                if (!t || !att) return;

                this.toast(`Downloading ${att.name}...`);
                try {
                    const fullAtt = await this.hydrateAttachmentBase64(t.accountEmail, att);
                    const bytes = this.decodeBase64SafeToBytes(fullAtt?.base64Data || '');
                    const resolvedMime = this.inferViewableMime(att);
                    const blob = new Blob([bytes], { type: resolvedMime });
                    const url = URL.createObjectURL(blob);
                    let dlName = att.name || 'attachment';
                    if (resolvedMime === 'message/rfc822' && !/\.eml$/i.test(dlName)) dlName += '.eml';
                    const a = document.createElement('a');
                    a.href = url; a.download = dlName;
                    document.body.appendChild(a); a.click(); a.remove();
                    URL.revokeObjectURL(url);
                } catch (err) {
                    this.toast(`Download failed: ${err.message}`);
                }
            },

            buildGmailReplyQuoteHtml(targetMsg) {
                if (!targetMsg || (!targetMsg.bodyHtml && !targetMsg.snippet)) return '';
                try {
                    const dt = new Date(Number(targetMsg.internalDate || Date.now()));
                    const dateStr = dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
                    const timeStr = dt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
                    const rawName = (targetMsg.senderName || '').trim();
                    const rawEmail = (targetMsg.senderEmail || '').trim();
                    const senderPart = (rawEmail && rawName && rawName.toLowerCase() !== rawEmail.toLowerCase())
                        ? `${esc(rawName)} &lt;<a href="mailto:${esc(rawEmail)}" target="_blank">${esc(rawEmail)}</a>&gt;`
                        : (rawEmail ? `&lt;<a href="mailto:${esc(rawEmail)}" target="_blank">${esc(rawEmail)}</a>&gt;` : esc(rawName || 'Sender'));

                    let innerQuoteHtml = targetMsg.bodyHtml
                        ? this.extractOwnReplyBodyHtml(targetMsg.bodyHtml, false)
                        : `<div>${esc(targetMsg.snippet || '')}</div>`;

                    const qDoc = new DOMParser().parseFromString(innerQuoteHtml, 'text/html');
                    qDoc.querySelectorAll('[data-pm-divider], [data-pm-orig-src]').forEach(el => {
                        el.removeAttribute('data-pm-divider');
                        el.removeAttribute('data-pm-orig-src');
                    });
                    // Skip oversized inline base64 images (>120KB) inside quoted history so replies stay instant & lightweight
                    qDoc.querySelectorAll('img[src^="data:image/"]').forEach(img => {
                        if ((img.getAttribute('src') || '').length > 120000) img.remove();
                    });
                    innerQuoteHtml = qDoc.body.innerHTML;

                    return `<div class="gmail_quote gmail_quote_container"><div dir="ltr" class="gmail_attr">On ${esc(dateStr)} at ${esc(timeStr)} ${senderPart} wrote:<br></div><blockquote class="gmail_quote" style="margin:0px 0px 0px 0.8ex;border-left:1px solid rgb(204,204,204);padding-left:1ex">${innerQuoteHtml}</blockquote></div>`;
                } catch (_) {
                    return '';
                }
            },

            async buildInlinePayload() {
                const t = this.threads.find(x => x.compositeKey === this.activeKey) || this.threadCache.get(this.activeKey);
                if (!t) return null;
                const acc = this.accounts.find(a => a.email === t.accountEmail);
                const targetMsg = this.getInlineTargetMessage(t);
                const htmlBody = document.getElementById('inlineReplyEditor').innerHTML.trim();

                if (this.replyMode === 'forward') {
                    const to = this.getRecipientFieldValue('inlineFwdTo');
                    const cc = this.getRecipientFieldValue('inlineFwdCc');
                    const bcc = this.getRecipientFieldValue('inlineFwdBcc');
                    if (!to && !cc && !bcc) { this.toast('Enter a recipient in To, Cc, or Bcc to forward'); return null; }
                    const hydratedAtts = await Promise.all(this.inlineFwdAtts.map(a => this.hydrateAttachmentBase64(t.accountEmail, a)));
                    const baseSub = targetMsg.subject || t.subject || '';
                    return {
                        fromEmail: acc.email, fromName: acc.displayName, to, cc, bcc,
                        subject: baseSub.toLowerCase().startsWith('fwd:') ? baseSub : `Fwd: ${baseSub}`,
                        htmlBody, attachments: [...hydratedAtts, ...this.inlineAtts], threadId: null
                    };
                }

                const rawTo = targetMsg.senderEmail === acc.email ? (targetMsg.to || targetMsg.senderEmail) : targetMsg.senderEmail;
                const to = formatEmailsOnly(rawTo) || rawTo;
                let cc = '';
                if (this.replyMode === 'replyAll') {
                    const allRecips = extractCleanEmailList(`${targetMsg.to || ''}, ${targetMsg.cc || ''}`)
                        .filter(em => em !== acc.email.toLowerCase() && !extractCleanEmailList(to).includes(em));
                    cc = allRecips.join(', ');
                }
                const baseSub = targetMsg.subject || t.subject || '';
                return {
                    fromEmail: acc.email, fromName: acc.displayName, to, cc, bcc: '',
                    subject: baseSub.toLowerCase().startsWith('re:') ? baseSub : `Re: ${baseSub}`,
                    htmlBody,
                    quotedReplyHtml: this.buildGmailReplyQuoteHtml(targetMsg),
                    inReplyTo: targetMsg.messageIdHeader || '',
                    references: [targetMsg.referencesHeader, targetMsg.messageIdHeader].filter(Boolean).join(' '),
                    attachments: [...this.inlineAtts], threadId: t.id
                };
            },

            async sendInline() {
                const payload = await this.buildInlinePayload();
                if (!payload) return;
                payload._fromInline = true;
                payload._inlineReplyMode = this.replyMode;
                payload._inlineMsgId = this.inlineReplyState?.msgId || null;
                payload._inlineFwdAtts = [...(this.inlineFwdAtts || [])];
                payload._inlineAtts = [...(this.inlineAtts || [])];
                this.closeInlineReplyBox(false);
                this.queueSendWithUndo(payload);
            },

            async popoutInlineReply() {
                let t = this.threads.find(x => x.compositeKey === this.activeKey) || this.threadCache.get(this.activeKey);
                if (!t) return;
                const mode = this.replyMode;

                if (mode === 'forward' && (!t.fullLoaded || t.schemaV !== 2)) {
                    const fullT = await this.fetchThreadSummary(t.accountEmail, t.id, 'full', true).catch(() => null);
                    if (fullT) {
                        this.replaceThreadEverywhere(fullT);
                        t = fullT;
                        this.syncFwdAttachmentsAfterChainChange('inlineReplyEditor');
                    }
                }

                const targetMsg = this.getInlineTargetMessage(t);
                const edHtml = document.getElementById('inlineReplyEditor').innerHTML;
                const rawCarriedAtts = [
                    ...this.inlineFwdAtts.map(a => ({ ...a, sourceAccountEmail: a.sourceAccountEmail || t.accountEmail })),
                    ...this.inlineAtts
                ];
                if (mode === 'forward' && rawCarriedAtts.length === 0) {
                    const srcMsgs = (this.inlineReplyState?.scope === 'msg' && targetMsg?.id) ? [targetMsg] : (t.messages || []);
                    srcMsgs.forEach(m => {
                        (m.attachments || []).forEach(a => {
                            if (!a.usedInline && !(/^noname(\..*)?$/i.test(String(a.name || '').trim()) && String(a.mimeType || '').toLowerCase().startsWith('image/'))) {
                                rawCarriedAtts.push({ ...a, sourceAccountEmail: t.accountEmail });
                            }
                        });
                    });
                }

                const fwdToVal = this.getRecipientFieldValue('inlineFwdTo');
                const fwdCcVal = this.getRecipientFieldValue('inlineFwdCc');
                const fwdBccVal = this.getRecipientFieldValue('inlineFwdBcc');
                const carriedFwdChain = (mode === 'forward' && this.inlineFwdChain) ? {
                    threadKey: this.inlineFwdChain.threadKey,
                    items: this.inlineFwdChain.items.map(it => ({ ...it })),
                    removedIds: [...this.inlineFwdChain.removedIds],
                    cachedHtml: { ...this.inlineFwdChain.cachedHtml }
                } : null;
                this.closeInlineReplyBox(true);

                const rawReplyTo = targetMsg.senderEmail === t.accountEmail ? (targetMsg.to || targetMsg.senderEmail) : targetMsg.senderEmail;
                let replyAllCc = '';
                if (mode === 'replyAll') {
                    replyAllCc = extractCleanEmailList(`${targetMsg.to || ''}, ${targetMsg.cc || ''}`)
                        .filter(em => em !== t.accountEmail.toLowerCase() && !extractCleanEmailList(rawReplyTo).includes(em))
                        .join(', ');
                }
                const baseSub = targetMsg.subject || t.subject || '';
                const cleanSub = mode === 'forward'
                    ? (baseSub.toLowerCase().startsWith('fwd:') ? baseSub : `Fwd: ${baseSub}`)
                    : (baseSub.toLowerCase().startsWith('re:') ? baseSub : `Re: ${baseSub}`);

                this.openCompose({
                    fromEmail: t.accountEmail,
                    to: mode === 'forward' ? fwdToVal : formatEmailsOnly(rawReplyTo),
                    cc: mode === 'forward' ? fwdCcVal : replyAllCc,
                    bcc: mode === 'forward' ? fwdBccVal : '',
                    subject: cleanSub,
                    bodyHtml: edHtml,
                    attachments: rawCarriedAtts,
                    fwdChain: carriedFwdChain,
                    threadId: mode === 'forward' ? null : t.id,
                    inReplyTo: mode === 'forward' ? '' : (targetMsg.messageIdHeader || ''),
                    references: mode === 'forward' ? '' : [targetMsg.referencesHeader, targetMsg.messageIdHeader].filter(Boolean).join(' '),
                    quotedReplyHtml: mode === 'forward' ? '' : this.buildGmailReplyQuoteHtml(targetMsg)
                });

                const openedSessId = this.activeComposeId;
                if (rawCarriedAtts.some(a => !a.base64Data)) {
                    Promise.all(rawCarriedAtts.map(a => this.hydrateAttachmentBase64(t.accountEmail, a))).then(hydrated => {
                        const valid = hydrated.filter(Boolean);
                        const sess = this.composeSessions.find(s => s.id === openedSessId);
                        if (sess) sess.attachments = valid;
                        if (this.activeComposeId === openedSessId) {
                            this.composeAtts = valid;
                            this.renderCompAtts();
                        }
                    }).catch(() => {});
                }
            },

            prepareBodyHtmlForExport(rawBodyHtml) {
                if (!rawBodyHtml) return '<p style="color:#64748b;font-style:italic;">(No content)</p>';
                try {
                    const doc = new DOMParser().parseFromString(rawBodyHtml, 'text/html');
                    const root = doc.querySelector('.gmail-html-body') || doc.body;
                    const clone = root.cloneNode(true);
                    clone.querySelectorAll('script, iframe, object, embed').forEach(el => el.remove());
                    normalizeInlineBodyAttachmentChips(clone, { applyLightPaperInline: true });

                    const isNearWhiteColor = (val) => {
                        const v = String(val || '').trim().toLowerCase();
                        if (!v) return false;
                        if (['#fff', '#ffffff', '#fefefe', '#fafafa', '#f8fafc', '#f5f5f5', '#f1f5f9', '#ededed', '#e5e5e5', 'white'].includes(v)) return true;
                        const rgb = v.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
                        if (rgb && Number(rgb[1]) > 220 && Number(rgb[2]) > 220 && Number(rgb[3]) > 220) return true;
                        return false;
                    };

                    const isVeryDarkBg = (val) => {
                        const v = String(val || '').trim().toLowerCase();
                        if (!v || v === 'transparent' || v === 'none') return false;
                        if (['#000', '#000000', '#080808', '#0a0a0a', '#0f172a', '#111', '#111111', '#121212', '#171717', '#1e293b', 'black'].includes(v)) return true;
                        const rgb = v.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
                        if (rgb && Number(rgb[1]) < 45 && Number(rgb[2]) < 45 && Number(rgb[3]) < 55) return true;
                        return false;
                    };

                    clone.querySelectorAll('*').forEach(el => {
                        if (el.classList?.contains('pm-inline-body-chip') || el.closest?.('.pm-inline-body-chip')) return;
                        // Remove scroll/clipping/filter properties that cause browser PDF engines to rasterize/crack vector glyphs
                        const st = el.style;
                        if (st) {
                            st.overflow = '';
                            st.overflowX = '';
                            st.overflowY = '';
                            st.maxHeight = '';
                            st.contain = '';
                            st.filter = '';
                            st.backdropFilter = '';
                            st.webkitBackdropFilter = '';
                            st.textShadow = 'none';
                            if (el.tagName !== 'IMG') {
                                const wPx = parseFloat(st.width || '0');
                                if (wPx > 620) { st.width = '100%'; st.maxWidth = '100%'; }
                                const minWPx = parseFloat(st.minWidth || '0');
                                if (minWPx > 500) { st.minWidth = '0'; }
                            }
                            if (isVeryDarkBg(st.backgroundColor) || isVeryDarkBg(el.getAttribute('bgcolor'))) {
                                st.backgroundColor = 'transparent';
                                el.removeAttribute('bgcolor');
                            }
                            if (isNearWhiteColor(st.color) && !st.backgroundColor) {
                                st.color = '#0f172a';
                            }
                        }
                        if (el.tagName === 'FONT' && isNearWhiteColor(el.getAttribute('color'))) {
                            el.setAttribute('color', '#0f172a');
                        }
                        if (['TABLE', 'TD', 'TH', 'DIV'].includes(el.tagName)) {
                            const wAttr = parseInt(el.getAttribute('width') || '0', 10);
                            if (wAttr > 620) el.removeAttribute('width');
                        }
                        if (el.tagName === 'IMG') {
                            el.removeAttribute('loading');
                            el.setAttribute('decoding', 'sync');
                        }
                    });

                    return `<div class="pm-export-body">${clone.innerHTML}</div>`;
                } catch (_) {
                    return `<div class="pm-export-body">${rawBodyHtml}</div>`;
                }
            },

            buildTranscriptInnerMarkup(t) {
                const exportedAt = formatInboxDateTime(Date.now());
                const rows = (t.messages || []).map((m, idx) => {
                    const cleanBody = this.prepareBodyHtmlForExport(m.bodyHtml);
                    const realExpAtts = (m.attachments || []).filter(a => a && !a.usedInline && !(/^noname(\..*)?$/i.test(String(a.name || '').trim()) && String(a.mimeType || '').toLowerCase().startsWith('image/')));
                    const attList = realExpAtts.length
                        ? `<div class="pm-exp-atts"><strong>Attachments (${realExpAtts.length}):</strong> ${realExpAtts.map(a => `${esc(a.name)} (${esc(a.size || '')})`).join(' &bull; ')}</div>`
                        : '';
                    return `
                        <section class="pm-exp-msg">
                            <div class="pm-exp-msg-head">
                                <div class="pm-exp-sender-wrap">
                                    <div class="pm-exp-sender"><strong>${esc(m.senderName || m.senderEmail || 'Unknown')}</strong> <span class="pm-exp-email">&lt;${esc(m.senderEmail || '')}&gt;</span></div>
                                    <div class="pm-exp-meta">To: ${esc(m.to || t.accountEmail)}${m.cc ? ` &bull; Cc: ${esc(m.cc)}` : ''}</div>
                                    ${(m.subject && m.subject !== t.subject) ? `<div class="pm-exp-meta">Subject: ${esc(m.subject)}</div>` : ''}
                                </div>
                                <div class="pm-exp-date">#${idx + 1} &bull; ${esc(m.timestamp || '')}</div>
                            </div>
                            <div class="pm-exp-msg-body">${cleanBody}</div>
                            ${attList}
                        </section>
                    `;
                }).join('');

                return `
                    <div class="pm-exp-wrap">
                        <header class="pm-exp-top">
                            <div class="pm-exp-kicker">PureMail Conversation Transcript</div>
                            <h1 class="pm-exp-title">${esc(t.subject || '(No Subject)')}</h1>
                            <div class="pm-exp-sub">Account: <strong>${esc(t.accountEmail)}</strong> &bull; ${(t.messages || []).length} message(s) &bull; Exported ${esc(exportedAt)}</div>
                        </header>
                        ${rows}
                    </div>
                `;
            },

            buildTranscriptHtml(t) {
                const inner = this.buildTranscriptInnerMarkup(t);
                return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${esc(t.subject || 'Conversation Transcript')}</title>
    <style>
        @page { size: A4 portrait; margin: 14mm 12mm; }
        * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        html, body {
            margin: 0;
            padding: 0;
            background: #ffffff;
            color: #0f172a;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Nirmala UI", "Noto Sans Bengali", "Noto Sans", Roboto, "Helvetica Neue", Arial, sans-serif;
            font-size: 13.5px;
            line-height: 1.62;
            -webkit-font-smoothing: antialiased;
            text-rendering: geometricPrecision;
        }
        .pm-exp-wrap { max-width: 780px; margin: 0 auto; padding: 16px; background: #ffffff; }
        .pm-exp-top { border-bottom: 2px solid #e2e8f0; padding-bottom: 12px; margin-bottom: 18px; break-inside: avoid; page-break-inside: avoid; }
        .pm-exp-kicker { font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: #059669; margin-bottom: 4px; }
        .pm-exp-title { font-size: 20px; font-weight: 700; line-height: 1.35; color: #0f172a; margin: 0 0 6px 0; word-break: break-word; }
        .pm-exp-sub { font-size: 11.5px; color: #475569; }
        .pm-exp-msg { border: 1px solid #cbd5e1; border-radius: 10px; padding: 14px 16px; margin-bottom: 14px; background: #ffffff; }
        .pm-exp-msg-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; border-bottom: 1px solid #e2e8f0; padding-bottom: 8px; margin-bottom: 12px; break-inside: avoid; page-break-inside: avoid; }
        .pm-exp-sender-wrap { min-width: 0; flex: 1; }
        .pm-exp-sender { font-size: 13px; color: #0f172a; word-break: break-word; }
        .pm-exp-email { color: #475569; font-weight: 400; font-size: 12px; }
        .pm-exp-meta { font-size: 11.5px; color: #475569; margin-top: 2px; word-break: break-word; }
        .pm-exp-date { font-size: 11px; color: #64748b; white-space: nowrap; flex-shrink: 0; }
        .pm-exp-msg-body, .pm-export-body { font-size: 13.5px; line-height: 1.62; color: #0f172a; overflow-wrap: anywhere; word-break: break-word; max-width: 100%; }
        .pm-export-body a { color: #2563eb; text-decoration: underline; word-break: break-all; }
        .pm-export-body img { max-width: 100% !important; height: auto !important; page-break-inside: avoid; break-inside: avoid; }
        .pm-export-body table { max-width: 100% !important; border-collapse: collapse; }
        .pm-export-body th, .pm-export-body td { word-break: break-word; overflow-wrap: anywhere; }
        .pm-export-body pre, .pm-export-body code { white-space: pre-wrap; word-break: break-word; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
        .pm-export-body blockquote { margin: 8px 0; padding-left: 12px; border-left: 3px solid #cbd5e1; color: #334155; }
        .pm-exp-atts { margin-top: 12px; padding-top: 8px; border-top: 1px dashed #cbd5e1; font-size: 11.5px; color: #334155; break-inside: avoid; page-break-inside: avoid; }
        ${this.getInlineBodyChipExportCss()}
        @media print {
            .pm-exp-wrap { max-width: 100%; padding: 0; }
        }
    </style>
</head>
<body>${inner}</body>
</html>`;
            },

            async printCleanPdfHtml(htmlDoc, docTitle) {
                let frame = document.getElementById('pmCleanPrintFrame');
                if (frame) frame.remove();
                frame = document.createElement('iframe');
                frame.id = 'pmCleanPrintFrame';
                frame.setAttribute('aria-hidden', 'true');
                // Off-screen A4-width layout viewport so fonts & tables compute crisp vector metrics without bitmap clipping
                frame.style.cssText = 'position:fixed;left:-12000px;top:0;width:820px;height:1120px;border:0;opacity:0;pointer-events:none;background:#ffffff;';
                document.body.appendChild(frame);

                const fDoc = frame.contentDocument || frame.contentWindow?.document;
                if (!fDoc || !frame.contentWindow) {
                    document.getElementById('printContainer').innerHTML = htmlDoc;
                    window.print();
                    return;
                }

                fDoc.open();
                fDoc.write(htmlDoc);
                fDoc.close();

                // Wait for any embedded images & fonts inside the isolated print iframe to finish decoding
                try {
                    const imgs = [...fDoc.querySelectorAll('img')];
                    const imgWait = Promise.all(imgs.map(img =>
                        img.complete ? Promise.resolve() : new Promise(res => { img.onload = res; img.onerror = res; })
                    ));
                    const fontWait = fDoc.fonts?.ready ? fDoc.fonts.ready : Promise.resolve();
                    await Promise.race([Promise.all([imgWait, fontWait]), sleep(1400)]);
                } catch (_) {}

                await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

                const prevTitle = document.title;
                document.title = docTitle;
                const restoreAfterPrint = () => {
                    document.title = prevTitle;
                    this.updateDocTitle();
                };

                try {
                    frame.contentWindow.focus();
                    frame.contentWindow.onafterprint = restoreAfterPrint;
                    frame.contentWindow.print();
                    setTimeout(restoreAfterPrint, 1800);
                } catch (_) {
                    restoreAfterPrint();
                    const w = window.open('', '_blank', 'width=900,height=780,menubar=yes,toolbar=yes,scrollbars=yes');
                    if (w) {
                        w.document.open();
                        w.document.write(htmlDoc);
                        w.document.close();
                        setTimeout(() => { w.focus(); w.print(); }, 350);
                    }
                }
            },

            async exportHistory(fmt) {
                this.closeAllPopovers();
                let t = this.threads.find(x => x.compositeKey === this.activeKey) || this.threadCache.get(this.activeKey);
                if (!t) return;
                if (!t.fullLoaded || t.schemaV !== 2 || t._hasDeferredMedia) {
                    this.toast('Preparing full conversation for export…');
                    t = await this.fetchThreadSummary(t.accountEmail, t.id, 'full', Boolean(t._hasDeferredMedia)).catch(() => t);
                }
                const safeSub = (t.subject || 'conversation').replace(/[^a-z0-9_-]+/gi, '_').replace(/^_+|_+$/g, '').slice(0, 45) || 'conversation';
                const htmlDoc = this.buildTranscriptHtml(t);

                if (fmt === 'pdf') {
                    const pc = document.getElementById('printContainer');
                    if (pc) pc.innerHTML = this.buildTranscriptInnerMarkup(t);
                    await this.printCleanPdfHtml(htmlDoc, `${safeSub}_History`);
                    return;
                }
                if (fmt === 'attach') {
                    const utf8Bytes = new TextEncoder().encode(htmlDoc);
                    let bin = '';
                    const chunk = 0x8000;
                    for (let i = 0; i < utf8Bytes.length; i += chunk) {
                        bin += String.fromCharCode(...utf8Bytes.subarray(i, i + chunk));
                    }
                    const b64 = btoa(bin);
                    const kb = Math.max(1, Math.round(utf8Bytes.length / 1024));
                    this.openCompose({
                        fromEmail: t.accountEmail,
                        subject: `Transcript: ${t.subject || '(No Subject)'}`,
                        bodyHtml: `<p>Hi,</p><p>Please find attached the conversation transcript for <strong>${esc(t.subject || '(No Subject)')}</strong>.</p>${this.getSignatureBlockHtml(t.accountEmail, 'new')}`,
                        attachments: [{
                            name: `${safeSub}_History.html`,
                            size: kb > 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`,
                            mimeType: 'text/html',
                            base64Data: b64
                        }]
                    });
                    return;
                }

                let content = htmlDoc, mime = 'text/html;charset=utf-8', ext = 'html';
                if (fmt === 'txt') {
                    ext = 'txt'; mime = 'text/plain;charset=utf-8';
                    content = `Subject: ${t.subject}\nAccount: ${t.accountEmail}\n\n` + t.messages.map(m => {
                        const tmp = document.createElement('div'); tmp.innerHTML = m.bodyHtml;
                        return `--- From: ${m.senderName} <${m.senderEmail}> (${m.timestamp}) ---\nSubject: ${m.subject || t.subject}\nTo: ${m.to}\n\n${tmp.innerText.trim()}\n`;
                    }).join('\n');
                } else if (fmt === 'eml') {
                    ext = 'eml'; mime = 'message/rfc822';
                    const last = t.messages[t.messages.length - 1] || {};
                    const cleanName = (last.senderName || 'Sender').replace(/["\r\n]/g, '').trim();
                    const encodedFrom = /^[ -~]*$/.test(cleanName) ? `"${cleanName}"` : encodeMimeSubject(cleanName);
                    const fromAddr = last.senderEmail || t.accountEmail || 'noreply@puremail.local';
                    const rfcDate = new Date(Number(last.internalDate || Date.now())).toUTCString();
                    const msgDomain = (t.accountEmail || 'gmail.com').split('@')[1] || 'gmail.com';
                    content = [
                        `Date: ${rfcDate}`,
                        `From: ${encodedFrom} <${fromAddr}>`,
                        `To: ${t.accountEmail}`,
                        `Subject: ${encodeMimeSubject(t.subject || '(No Subject)')}`,
                        `Message-ID: <pm_exp_${t.id || Date.now()}@${msgDomain}>`,
                        'MIME-Version: 1.0',
                        'Content-Type: text/html; charset="UTF-8"',
                        'Content-Transfer-Encoding: base64',
                        '',
                        encodeStandardBase64Wrapped(htmlDoc),
                        ''
                    ].join('\r\n');
                }

                const blob = new Blob([content], { type: mime });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url; a.download = `${safeSub}_History.${ext}`;
                document.body.appendChild(a); a.click(); a.remove();
                URL.revokeObjectURL(url);
                this.toast(`Downloaded ${safeSub}_History.${ext}`);
            },

};
