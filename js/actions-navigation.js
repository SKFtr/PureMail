// PureMail v45 — Mail Actions (Delete/Archive/Spam/Snooze/Bulk), Navigation & Adv Search
import { batchRun, extractEmailsFromHeader, parseSearchQueryAST } from './shared.js?v=58';

export const actionsNavigationMethods = {
            // =====================================================================
            // MAIL ACTIONS: DELETE, ARCHIVE, SPAM, SNOOZE, IMPORTANT & BULK
            // =====================================================================
            surgicallyRemoveThreadRow(ck, splitLayoutChanged = false) {
                const listEl = document.getElementById('threadListEl');
                const visible = this.getVisibleThreads();
                const cntEl = document.getElementById('listCount');
                if (cntEl) cntEl.textContent = visible.length;

                if (!listEl || visible.length === 0) {
                    this.renderThreadList();
                    return;
                }
                const rowEl = listEl.querySelector(`[data-ck="${CSS.escape(ck)}"]`);
                if (rowEl) {
                    rowEl.remove();
                    listEl._pmLastHtml = null;
                    if (splitLayoutChanged) {
                        // Update subject line clamping class in-place without regenerating 80 DOM rows!
                        listEl.querySelectorAll('.email-row [title]').forEach(subEl => {
                            subEl.classList.remove('line-clamp-2', 'break-words');
                            subEl.classList.add('truncate');
                        });
                    }
                    if (this.selectedKeys.has(ck)) {
                        this.selectedKeys.delete(ck);
                        this.syncBulkBarUI();
                    }
                } else {
                    this.renderThreadList();
                }
            },

            purgeThreadLocally(ck) {
                const t = this.threads.find(x => x.compositeKey === ck) || this.threadCache.get(ck);
                this.purgeComposeSessionsForThread(ck, t?.id || null);
                this.threads = this.threads.filter(x => x.compositeKey !== ck);
                this.removeThreadFromSessionViews(ck);
                this.threadCache.delete(ck);
                this.selectedKeys.delete(ck);
                this.minimizedThreads = this.minimizedThreads.filter(k => k !== ck);
                if (t) this.knownIds[t.accountEmail]?.delete(t.id);
                if (this.activeKey === ck) {
                    this.closeInlineReplyBox(false);
                    this.activeKey = null;
                }
            },

            async quickDeleteThread(ck) {
                const t = this.threads.find(x => x.compositeKey === ck) || this.threadCache.get(ck);
                if (!t) return;

                if (t._isScheduled || this.currentFolder === 'scheduled') {
                    const sid = t._scheduledId || (ck.includes('::sched_') ? ck.split('::sched_')[1] : '');
                    if (sid) await this.deleteScheduledSend(sid, false);
                    return;
                }

                if (this.currentFolder === 'trash' || t.inTrash) {
                    this.confirm('Delete Forever?', `Permanently delete "${t.subject}" from Gmail? This cannot be undone.`, () => {
                        const accEmail = t.accountEmail;
                        const tid = t.id;
                        const wasActive = this.activeKey === ck;
                        this.purgeThreadLocally(ck);
                        if (wasActive) this.updateSplitPaneLayout();
                        this.surgicallyRemoveThreadRow(ck, wasActive);
                        this.renderMinimizedDock();
                        this.schedulePersistFastCache();
                        this.toast('Permanently deleted forever');
                        this.gmailReq(accEmail, `/threads/${tid}`, { method: 'DELETE' }).catch(err => {
                            this.toast(`Permanent delete failed: ${err.message}`);
                        });
                    });
                    return;
                }

                let unreadChanged = false;
                if (t.unread && (t.labelIds || []).includes('INBOX')) {
                    const acc = this.accounts.find(a => a.email === t.accountEmail);
                    if (acc && acc.unread > 0) { acc.unread--; unreadChanged = true; }
                }
                const wasActive = this.activeKey === ck;
                const hadDocked = this.minimizedThreads.includes(ck);

                this.purgeComposeSessionsForThread(ck, t.id);
                delete t._archivedLocally;
                if (Array.isArray(this.meta.archivedIds) && this.meta.archivedIds.includes(ck)) {
                    this.meta.archivedIds = this.meta.archivedIds.filter(k => k !== ck);
                    this.saveMeta(false);
                }
                t.inTrash = true;
                t.labelIds = [...(t.labelIds || []).filter(l => l !== 'INBOX'), 'TRASH'];
                this.threads = this.threads.filter(x => x.compositeKey !== ck);
                this.selectedKeys.delete(ck);
                this.minimizedThreads = this.minimizedThreads.filter(k => k !== ck);
                this.removeThreadFromSessionViews(ck, vk => !vk.includes('::trash::'));
                ['ALL', t.accountEmail].forEach(sc => this.completedViews.delete(this.getViewCacheKey(sc, 'trash', 'ALL', '')));
                if (wasActive) {
                    this.closeInlineReplyBox(false);
                    this.activeKey = null;
                    this.updateSplitPaneLayout();
                }

                this.surgicallyRemoveThreadRow(ck, wasActive);
                this.syncBulkBarUI();
                if (hadDocked) this.renderMinimizedDock();
                if (unreadChanged) {
                    this.updateDocTitle();
                    this.renderAccountControls();
                    this.renderSidebar();
                }
                this.schedulePersistFastCache();

                this.toast('Moved to Trash', async () => {
                    t.inTrash = false;
                    t.labelIds = [...(t.labelIds || []).filter(l => l !== 'TRASH'), 'INBOX'];
                    this.completedViews.clear();
                    await this.gmailReq(t.accountEmail, `/threads/${t.id}/untrash`, { method: 'POST' }).catch(() => {});
                    await this.loadCurrentMailbox(true);
                });

                this.gmailReq(t.accountEmail, `/threads/${t.id}/trash`, { method: 'POST' }).catch(err => {
                    this.toast(`Trash failed: ${err.message}`);
                });
            },

            deleteActiveThread() { if (this.activeKey) this.quickDeleteThread(this.activeKey); },

            emptyTrashNow() {
                const trashItems = [...this.threads];
                if (!trashItems.length) return;
                this.confirm('Empty Trash Now?', `Permanently delete all ${trashItems.length} conversation(s) in Trash forever?`, () => {
                    trashItems.forEach(t => this.purgeThreadLocally(t.compositeKey));
                    this.updateSplitPaneLayout();
                    this.renderThreadList();
                    this.renderMinimizedDock();
                    this.schedulePersistFastCache();
                    this.toast('Trash emptied permanently');
                    batchRun(trashItems, 8, (t) =>
                        this.gmailReq(t.accountEmail, `/threads/${t.id}`, { method: 'DELETE' }).catch(() => {})
                    );
                });
            },

            async quickRestoreThread(ck, silent = false) {
                const t = this.threads.find(x => x.compositeKey === ck) || this.threadCache.get(ck);
                if (!t) return;
                const lbls = t.labelIds || [];
                const wasTrash = Boolean(t.inTrash || this.currentFolder === 'trash' || lbls.includes('TRASH'));
                const wasSpam = Boolean(t.inSpam || this.currentFolder === 'spam' || lbls.includes('SPAM'));
                const wasInInbox = lbls.includes('INBOX');
                const wasActive = this.activeKey === ck;

                const lastMsgId = t.messages?.[t.messages.length - 1]?.id || t.id;
                this.meta.manualInboxMsgIds = this.meta.manualInboxMsgIds || {};
                this.meta.manualInboxMsgIds[ck] = lastMsgId;
                t.inTrash = false;
                t.inSpam = false;
                delete t._archivedLocally;
                if (Array.isArray(this.meta.archivedIds) && this.meta.archivedIds.includes(ck)) {
                    this.meta.archivedIds = this.meta.archivedIds.filter(k => k !== ck);
                    this.saveMeta(true);
                }
                t.labelIds = [...new Set([...lbls.filter(l => l !== 'TRASH' && l !== 'SPAM'), 'INBOX'])];

                if (!wasInInbox && t.unread) {
                    const acc = this.accounts.find(a => a.email === t.accountEmail);
                    if (acc) acc.unread = (Number(acc.unread) || 0) + 1;
                }

                this.selectedKeys.delete(ck);
                this.removeThreadFromSessionViews(ck, vk => vk.includes('::trash::') || vk.includes('::spam::') || vk.includes('::archived::'));
                ['ALL', t.accountEmail].forEach(sc => {
                    ['ALL', t.category || 'PRIMARY'].forEach(cat => {
                        const inboxVk = this.getViewCacheKey(sc, 'inbox', cat, '');
                        if (this.viewMap.has(inboxVk) && (cat === 'ALL' || (t.category || 'PRIMARY') === cat)) {
                            this.upsertThreadIntoViewCache(inboxVk, t);
                        } else {
                            this.completedViews.delete(inboxVk);
                        }
                    });
                    const allVk = this.getViewCacheKey(sc, 'allmail', 'ALL', '');
                    if (this.viewMap.has(allVk)) this.upsertThreadIntoViewCache(allVk, t);
                    else this.completedViews.delete(allVk);
                });

                const removeFromCurrentView = !this.searchQuery && ['trash', 'spam', 'archived'].includes(this.currentFolder);
                if (removeFromCurrentView) {
                    this.threads = this.threads.filter(x => x.compositeKey !== ck);
                    if (wasActive) {
                        this.closeInlineReplyBox(false);
                        this.activeKey = null;
                    }
                } else {
                    this.replaceThreadEverywhere(t);
                }

                if (!silent) {
                    this.updateDocTitle();
                    this.renderAccountControls();
                    if (removeFromCurrentView) {
                        if (wasActive) this.updateSplitPaneLayout();
                        this.surgicallyRemoveThreadRow(ck, wasActive);
                    } else {
                        this.renderThreadList();
                        if (wasActive) this.renderReader();
                    }
                    this.syncBulkBarUI();
                    this.renderSidebar();
                    this.schedulePersistFastCache();
                    this.toast('Moved to Inbox');
                }

                (async () => {
                    try {
                        if (wasTrash) {
                            await this.gmailReq(t.accountEmail, `/threads/${t.id}/untrash`, { method: 'POST' });
                        }
                        const modBody = { addLabelIds: ['INBOX'] };
                        if (wasSpam) modBody.removeLabelIds = ['SPAM'];
                        await this.gmailReq(t.accountEmail, `/threads/${t.id}/modify`, {
                            method: 'POST',
                            body: JSON.stringify(modBody)
                        });
                        this.refreshAccurateUnreadCount?.(t.accountEmail);
                    } catch (err) {
                        if (!silent) this.toast(err.message);
                    }
                })();
            },

            async bulkRestore() {
                const keys = [...this.selectedKeys];
                if (!keys.length) return;
                this.selectedKeys.clear();
                for (const ck of keys) {
                    await this.quickRestoreThread(ck, true);
                }
                this.updateDocTitle();
                this.updateSplitPaneLayout();
                this.renderAccountControls();
                this.syncBulkBarUI();
                this.renderSidebar();
                this.renderThreadList();
                if (this.activeKey) this.renderReader();
                this.schedulePersistFastCache();
                this.toast(`Moved ${keys.length} conversation(s) to Inbox`);
            },

            async restoreActiveThread() {
                if (!this.activeKey) return;
                await this.quickRestoreThread(this.activeKey, false);
            },

            async unsnoozeActiveThread() {
                const ck = this.activeKey;
                const t = this.meta.snoozed?.[ck] || this.threadCache.get(ck);
                if (!t) return;
                delete t.snoozedUntil;
                delete this.meta.snoozed[ck];
                t.labelIds = [...new Set([...(t.labelIds || []), 'INBOX'])];
                this.threads = this.threads.filter(x => x.compositeKey !== ck);
                ['ALL', t.accountEmail].forEach(sc => this.completedViews.delete(this.getViewCacheKey(sc, 'inbox', 'ALL', '')));
                this.activeKey = null;
                this.saveMeta();
                this.updateSplitPaneLayout();
                this.renderSidebar();
                this.renderThreadList();
                this.toast('Unsnoozed back to Inbox');

                this.gmailReq(t.accountEmail, `/threads/${t.id}/modify`, {
                    method: 'POST', body: JSON.stringify({ addLabelIds: ['INBOX'] })
                }).catch(() => {});
            },

            async toggleImportantActive() {
                const t = this.threads.find(x => x.compositeKey === this.activeKey) || this.threadCache.get(this.activeKey);
                if (!t) return;
                t.important = !t.important;
                t.labelIds = t.important ? [...new Set([...(t.labelIds || []), 'IMPORTANT'])] : (t.labelIds || []).filter(l => l !== 'IMPORTANT');
                ['ALL', t.accountEmail].forEach(sc => this.completedViews.delete(this.getViewCacheKey(sc, 'important', 'ALL', '')));

                const impBtn = document.getElementById('readerImportantBtn');
                if (impBtn) impBtn.innerHTML = `<i class="${t.important ? 'ph-fill text-amber-500' : 'ph'} ph-bookmark-simple text-lg"></i>`;
                if (this.currentFolder === 'important' && !t.important) {
                    this.threads = this.threads.filter(x => x.compositeKey !== t.compositeKey);
                    this.activeKey = null;
                    this.updateSplitPaneLayout();
                }
                this.renderThreadList();

                this.gmailReq(t.accountEmail, `/threads/${t.id}/modify`, {
                    method: 'POST', body: JSON.stringify(t.important ? { addLabelIds: ['IMPORTANT'] } : { removeLabelIds: ['IMPORTANT'] })
                }).catch(() => {});
            },

            async quickArchiveThread(ck, silent = false) {
                const t = this.threads.find(x => x.compositeKey === ck) || this.threadCache.get(ck);
                if (!t) return;
                let unreadChanged = false;
                if (t.unread && (t.labelIds || []).includes('INBOX')) {
                    const acc = this.accounts.find(a => a.email === t.accountEmail);
                    if (acc && acc.unread > 0) { acc.unread--; unreadChanged = true; }
                }
                const wasActive = this.activeKey === ck;
                t.labelIds = (t.labelIds || []).filter(l => l !== 'INBOX');
                if (!t.snoozedUntil) {
                    t._archivedLocally = true;
                    const archSet = new Set(this.meta.archivedIds || []);
                    archSet.add(ck);
                    this.meta.archivedIds = [...archSet].slice(-1000);
                    this.saveMeta(true);
                    ['ALL', t.accountEmail].forEach(sc => {
                        const archVk = this.getViewCacheKey(sc, 'archived', 'ALL', '');
                        if (this.viewMap.has(archVk)) this.upsertThreadIntoViewCache(archVk, t);
                        else this.completedViews.delete(archVk);
                    });
                }
                this.removeThreadFromSessionViews(ck, vk => vk.includes('::inbox::'));

                const removeFromCurrent = !this.searchQuery && this.currentFolder === 'inbox';
                if (removeFromCurrent) {
                    this.threads = this.threads.filter(x => x.compositeKey !== ck);
                    if (wasActive) {
                        this.closeInlineReplyBox(false);
                        this.activeKey = null;
                    }
                } else {
                    this.replaceThreadEverywhere(t);
                }

                if (!silent) {
                    if (removeFromCurrent) {
                        if (wasActive) this.updateSplitPaneLayout();
                        this.surgicallyRemoveThreadRow(ck, wasActive);
                    } else {
                        this.renderThreadList();
                        if (wasActive) this.renderReader();
                    }
                    if (unreadChanged) {
                        this.updateDocTitle();
                        this.renderAccountControls();
                        this.renderSidebar();
                    }
                    this.schedulePersistFastCache();
                    this.toast('Conversation archived');
                }
                this.gmailReq(t.accountEmail, `/threads/${t.id}/modify`, {
                    method: 'POST', body: JSON.stringify({ removeLabelIds: ['INBOX'] })
                }).catch(() => {});
            },

            archiveActiveThread() { if (this.activeKey) this.quickArchiveThread(this.activeKey); },

            async spamActiveThread() {
                const t = this.threads.find(x => x.compositeKey === this.activeKey) || this.threadCache.get(this.activeKey);
                if (!t) return;
                const ck = t.compositeKey;
                if (t.unread && (t.labelIds || []).includes('INBOX')) {
                    const acc = this.accounts.find(a => a.email === t.accountEmail);
                    if (acc && acc.unread > 0) acc.unread--;
                }
                delete t._archivedLocally;
                if (Array.isArray(this.meta.archivedIds) && this.meta.archivedIds.includes(ck)) {
                    this.meta.archivedIds = this.meta.archivedIds.filter(k => k !== ck);
                    this.saveMeta(false);
                }
                t.inSpam = true;
                t.labelIds = [...(t.labelIds || []).filter(l => l !== 'INBOX'), 'SPAM'];
                this.threads = this.threads.filter(x => x.compositeKey !== ck);
                this.removeThreadFromSessionViews(ck, vk => !vk.includes('::spam::'));
                ['ALL', t.accountEmail].forEach(sc => this.completedViews.delete(this.getViewCacheKey(sc, 'spam', 'ALL', '')));
                this.activeKey = null;

                this.updateDocTitle();
                this.updateSplitPaneLayout();
                this.renderAccountControls();
                this.renderSidebar();
                this.renderThreadList();
                this.toast('Reported as Spam');

                this.gmailReq(t.accountEmail, `/threads/${t.id}/modify`, {
                    method: 'POST', body: JSON.stringify({ addLabelIds: ['SPAM'], removeLabelIds: ['INBOX'] })
                }).catch(() => {});
            },

            async toggleStarThread(ck) {
                const t = this.threads.find(x => x.compositeKey === ck) || this.threadCache.get(ck);
                if (!t) return;
                t.starred = !t.starred;
                t.labelIds = t.starred ? [...new Set([...(t.labelIds || []), 'STARRED'])] : (t.labelIds || []).filter(l => l !== 'STARRED');
                ['ALL', t.accountEmail].forEach(sc => this.completedViews.delete(this.getViewCacheKey(sc, 'starred', 'ALL', '')));

                // 0ms surgical DOM update without rebuilding list or reader!
                if (this.currentFolder === 'starred' && !t.starred) {
                    this.threads = this.threads.filter(x => x.compositeKey !== ck);
                    if (this.activeKey === ck) this.activeKey = null;
                    this.updateSplitPaneLayout();
                    this.renderThreadList();
                } else {
                    const rowStar = document.querySelector(`#threadListEl [data-ck="${CSS.escape(ck)}"] [data-row-star="1"]`);
                    if (rowStar) rowStar.className = `${t.starred ? 'ph-fill ph-star text-amber-400' : 'ph ph-star'} text-sm`;
                }
                if (this.activeKey === ck) {
                    this.renderReader();
                }

                this.gmailReq(t.accountEmail, `/threads/${t.id}/modify`, {
                    method: 'POST', body: JSON.stringify(t.starred ? { addLabelIds: ['STARRED'] } : { removeLabelIds: ['STARRED'] })
                }).catch(() => {});
            },

            async quickToggleUnread(ck) {
                const t = this.threads.find(x => x.compositeKey === ck) || this.threadCache.get(ck);
                if (!t) return;
                const nextUnread = !t.unread;
                this.applyThreadReadStateLocally(ck, nextUnread, {
                    syncBadges: true,
                    syncDom: this.quickTab !== 'unread',
                    persist: true
                });
                if (this.quickTab === 'unread') {
                    this.renderThreadList();
                }

                this.gmailReq(t.accountEmail, `/threads/${t.id}/modify`, {
                    method: 'POST',
                    body: JSON.stringify(nextUnread ? { addLabelIds: ['UNREAD'] } : { removeLabelIds: ['UNREAD'] })
                }).then(() => {
                    const opt = this._optimisticReadState?.get(ck);
                    if (opt && opt.unread === nextUnread) opt.until = Date.now() + 8000;
                }).catch(() => {});
            },

            markActiveUnread() {
                if (!this.activeKey) return;
                const ck = this.activeKey;
                const rowAnchor = this.captureThreadListAnchor(ck) || this.captureThreadListAnchor();
                this.activeKey = null;
                this.resetReaderScroll();
                this._suppressListAutoAnchor = true;
                try {
                    this.updateSplitPaneLayout();
                    this.quickToggleUnread(ck);
                    if (rowAnchor) this.restoreThreadListAnchor(rowAnchor);
                } finally {
                    this._suppressListAutoAnchor = false;
                }
            },

            snoozeActive(untilLabel) {
                const t = this.threads.find(x => x.compositeKey === this.activeKey) || this.threadCache.get(this.activeKey);
                if (!t) return;
                this.closeAllPopovers();
                t.snoozedUntil = untilLabel;
                this.meta.snoozed[t.compositeKey] = t;
                this.saveMeta();
                this.quickArchiveThread(t.compositeKey, true);
                this.updateDocTitle();
                this.updateSplitPaneLayout();
                this.renderAccountControls();
                this.renderSidebar();
                this.renderThreadList();
                this.toast(`Snoozed until ${untilLabel}`);
            },

            toggleSelectThread(ck, checked) {
                if (checked) this.selectedKeys.add(ck);
                else this.selectedKeys.delete(ck);
                // 0ms surgical update — no 80-row list rebuild on checkbox click!
                const rowCb = document.querySelector(`#threadListEl [data-ck="${CSS.escape(ck)}"] [data-row-cb="1"]`);
                if (rowCb && rowCb.checked !== checked) rowCb.checked = checked;
                this.syncBulkBarUI();
            },

            toggleSelectAll(checked) {
                const vis = this.getVisibleThreads();
                if (checked) vis.forEach(t => this.selectedKeys.add(t.compositeKey));
                else this.selectedKeys.clear();
                document.querySelectorAll('#threadListEl [data-row-cb="1"]').forEach(cb => { cb.checked = checked; });
                this.syncBulkBarUI();
            },

            clearSelection() {
                if (!this.selectedKeys.size) return;
                this.selectedKeys.clear();
                document.querySelectorAll('#threadListEl [data-row-cb="1"]').forEach(cb => { cb.checked = false; });
                const sa = document.getElementById('selectAllBox');
                if (sa) {
                    sa.checked = false;
                    sa.indeterminate = false;
                }
                this.syncBulkBarUI();
            },

            async bulkRead(markRead) {
                const keys = [...this.selectedKeys];
                if (!keys.length) return;
                this.selectedKeys.clear();
                const targets = [];
                const nextUnread = !markRead;
                for (const ck of keys) {
                    const t = this.threads.find(x => x.compositeKey === ck) || this.threadCache.get(ck);
                    if (!t || Boolean(t.unread) === nextUnread) continue;
                    this.applyThreadReadStateLocally(ck, nextUnread, {
                        syncBadges: false,
                        syncDom: this.quickTab !== 'unread',
                        persist: false
                    });
                    targets.push(t);
                }
                this.syncBulkBarUI();
                this.updateDocTitle();
                this.renderAccountControls();
                this.renderSidebar();
                if (this.quickTab === 'unread') {
                    this.renderThreadList();
                }
                this.saveQuickSnapshot(this.getViewCacheKey(), this.threads);
                this.schedulePersistFastCache();
                this.toast(`Marked ${keys.length} conversation(s) as ${markRead ? 'read' : 'unread'}`);

                batchRun(targets, 8, (t) =>
                    this.gmailReq(t.accountEmail, `/threads/${t.id}/modify`, {
                        method: 'POST',
                        body: JSON.stringify(markRead ? { removeLabelIds: ['UNREAD'] } : { addLabelIds: ['UNREAD'] })
                    }).catch(() => {})
                );
            },

            async bulkApplyFolder(folderId, skipInbox = null) {
                this.closeAllPopovers();
                const keys = [...this.selectedKeys];
                if (!keys.length) return;
                this.selectedKeys.clear();
                const shouldSkipInbox = typeof skipInbox === 'boolean' ? skipInbox : (this.bulkFolderActionMode === 'move');
                for (const ck of keys) {
                    this.assignThreadToCustomFolder(ck, folderId, shouldSkipInbox, true);
                }
                this.updateSplitPaneLayout();
                this.renderSidebar();
                this.renderThreadList();
                if (this.activeKey) this.renderReader();
                const f = this.meta.customFolders.find(x => x.id === folderId);
                this.toast(shouldSkipInbox
                    ? `Moved ${keys.length} conversation(s) from Inbox to "${f?.name || 'folder'}"`
                    : `Tagged ${keys.length} conversation(s) with "${f?.name || 'folder'}" (Kept in Inbox)`);
            },

            async bulkMoveToFolder(folderId) {
                return this.bulkApplyFolder(folderId, this.bulkFolderActionMode === 'move');
            },

            async bulkRemoveFromFolder(folderId) {
                this.closeAllPopovers();
                const keys = [...this.selectedKeys];
                if (!keys.length) return;
                this.selectedKeys.clear();
                for (const ck of keys) {
                    this.removeThreadFromCustomFolder(ck, folderId, true);
                }
                this.updateSplitPaneLayout();
                this.renderSidebar();
                this.renderThreadList();
                if (this.activeKey) this.renderReader();
                const f = this.meta.customFolders.find(x => x.id === folderId);
                this.toast(`Removed "${f?.name || 'folder'}" tag from ${keys.length} conversation(s)`);
            },

            async bulkArchive() {
                const keys = [...this.selectedKeys];
                if (!keys.length) return;
                this.selectedKeys.clear();
                for (const ck of keys) {
                    this.quickArchiveThread(ck, true);
                }
                this.updateDocTitle();
                this.updateSplitPaneLayout();
                this.renderAccountControls();
                this.renderSidebar();
                this.renderThreadList();
                this.schedulePersistFastCache();
                this.toast(`Archived ${keys.length} conversation(s)`);
            },

            async bulkDeleteAction() {
                const keys = [...this.selectedKeys];
                if (!keys.length) return;
                if (this.currentFolder === 'scheduled') {
                    this.confirm('Delete Selected Scheduled Messages?', `Cancel and permanently delete ${keys.length} scheduled message(s)?`, async () => {
                        await this.ensureScheduledPayloadsHydrated();
                        const sids = keys.map(ck => ck.includes('::sched_') ? ck.split('::sched_')[1] : '').filter(Boolean);
                        this.selectedKeys.clear();
                        if (this.hasCloudWorkerConfigured?.()) {
                            await Promise.all(sids.map(sid =>
                                this.cloudWorkerFetch(`/jobs/${encodeURIComponent(sid)}`, { method: 'DELETE' }).catch(() => null)
                            ));
                        }
                        sids.forEach(sid => this.removeScheduledRecordPermanently(sid));
                        this.syncBulkBarUI();
                        this.toast(`Deleted ${sids.length} scheduled message(s)`);
                    });
                    return;
                }
                if (this.currentFolder === 'trash') {
                    this.confirm('Delete Selected Forever?', `Permanently delete ${keys.length} conversation(s)?`, () => {
                        const targets = keys.map(ck => this.threads.find(x => x.compositeKey === ck) || this.threadCache.get(ck)).filter(Boolean);
                        this.selectedKeys.clear();
                        keys.forEach(ck => this.purgeThreadLocally(ck));
                        this.updateSplitPaneLayout();
                        this.renderThreadList();
                        this.renderMinimizedDock();
                        this.schedulePersistFastCache();
                        this.toast(`Permanently deleted ${targets.length} conversation(s)`);
                        batchRun(targets, 8, (t) =>
                            this.gmailReq(t.accountEmail, `/threads/${t.id}`, { method: 'DELETE' }).catch(() => {})
                        );
                    });
                } else {
                    const keySet = new Set(keys);
                    const targets = [];
                    this.selectedKeys.clear();
                    for (const ck of keys) {
                        const t = this.threads.find(x => x.compositeKey === ck) || this.threadCache.get(ck);
                        if (t) {
                            if (t.unread && (t.labelIds || []).includes('INBOX')) {
                                const acc = this.accounts.find(a => a.email === t.accountEmail);
                                if (acc && acc.unread > 0) acc.unread--;
                            }
                            this.purgeComposeSessionsForThread(ck, t.id);
                            t.inTrash = true;
                            t.labelIds = [...(t.labelIds || []).filter(l => l !== 'INBOX'), 'TRASH'];
                            targets.push(t);
                        } else {
                            this.purgeComposeSessionsForThread(ck, null);
                        }
                        this.removeThreadFromSessionViews(ck, vk => !vk.includes('::trash::'));
                        if (this.activeKey === ck) {
                            this.activeKey = null;
                            this.resetInlineReplyDOM();
                        }
                    }
                    this.threads = this.threads.filter(x => !keySet.has(x.compositeKey));
                    this.completedViews.delete(this.getViewCacheKey(this.accountScope, 'trash', 'ALL', ''));
                    this.updateDocTitle();
                    this.updateSplitPaneLayout();
                    this.renderAccountControls();
                    this.renderSidebar();
                    this.renderThreadList();
                    this.schedulePersistFastCache();
                    this.toast(`Moved ${keys.length} conversation(s) to Trash`);

                    batchRun(targets, 8, (t) =>
                        this.gmailReq(t.accountEmail, `/threads/${t.id}/trash`, { method: 'POST' }).catch(() => {})
                    );
                }
            },

            // =====================================================================
            // NAVIGATION & ADVANCED GMAIL SEARCH
            // =====================================================================
            async selectAccountScope(scope) {
                this.stopPagination();
                this.accountScope = scope;
                this.searchQuery = '';
                this.searchFallbackUsed = false;
                this.activeSearchAccounts = [];
                const sInp = document.getElementById('searchInput');
                if (sInp) sInp.value = '';
                document.getElementById('clearSearchBtn')?.classList.add('hidden');
                this.searchSelectedAccounts = this.getDefaultAdvSearchAccounts();
                this.resetAdvSearch();
                this._contactsDirty = true;
                if (scope && scope !== 'ALL') {
                    this.prefs.lastSingleAccount = scope;
                    this.savePrefs();
                }
                if (this.meta.customFolders.some(cf => cf.id === this.currentFolder)) {
                    const stillVisible = this.getScopedCustomFolders(scope).some(cf => cf.id === this.currentFolder);
                    if (!stillVisible) this.currentFolder = 'inbox';
                }
                if (this.contactGroupFilter !== 'ALL' && !this.getScopedContactGroups(scope).some(g => g.id === this.contactGroupFilter)) {
                    this.contactGroupFilter = 'ALL';
                }
                this.activeKey = null;
                this.readerOnlyMode = false;
                this.selectedKeys.clear();
                this.closeAllPopovers();
                this.resetListScroll();
                this.resetReaderScroll();
                this.renderAccountControls();
                this.renderSidebar();
                requestAnimationFrame(() => {
                    const selector = scope === 'ALL'
                        ? '#railUnifiedBtn'
                        : `#accountRailAvatars > button.pm-rail-acc-btn[data-acc-email="${CSS.escape(scope)}"]`;
                    const btn = document.querySelector(selector);
                    if (btn && btn.offsetParent !== null) {
                        btn.focus({ preventScroll: true });
                    }
                });
                this.renderTasks();
                this.renderMinimizedDock();
                this.renderSnippetBars();
                await this.loadCurrentMailbox();
            },

            async selectFolder(folderId) {
                const wasAlreadyInbox = this.currentFolder === 'inbox' && folderId === 'inbox';
                this.stopPagination();
                this.currentFolder = folderId;
                if (folderId === 'inbox') {
                    if (wasAlreadyInbox) this.currentCategory = 'ALL';
                    if (this.quickTab !== 'all') {
                        this.quickTab = 'all';
                        document.querySelectorAll('.qtab-btn').forEach(b => {
                            const on = b.dataset.qtab === 'all';
                            b.className = on
                                ? 'qtab-btn px-2 py-0.5 rounded-md font-semibold bg-white dark:bg-slate-700 shadow-2xs'
                                : 'qtab-btn px-2 py-0.5 rounded-md font-medium text-slate-500';
                        });
                    }
                }
                this.activeKey = null;
                this.searchQuery = '';
                this.activeSearchAccounts = [];
                this.resetAdvSearch();
                document.getElementById('searchInput').value = '';
                document.getElementById('clearSearchBtn').classList.add('hidden');
                this.selectedKeys.clear();
                this.toggleMobileSidebar(false);
                this.resetListScroll();
                this.resetReaderScroll();
                await this.loadCurrentMailbox();
                if (folderId === 'sent') {
                    this.refreshSentThreadsWithReplies?.().catch(() => {});
                }
            },

            async selectCategory(catId) {
                this.currentCategory = catId;
                this.activeKey = null;
                this.resetListScroll();
                this.resetReaderScroll();
                const allInboxKey = this.getViewCacheKey(this.accountScope, 'inbox', 'ALL', '');
                if (this.currentFolder === 'inbox' && !this.searchQuery && this.completedViews.has(allInboxKey) && this.viewMap.has(allInboxKey)) {
                    const allInbox = this.viewMap.get(allInboxKey) || [];
                    const filtered = catId === 'ALL' ? allInbox : allInbox.filter(t => t.category === catId);
                    const catKey = this.getViewCacheKey();
                    this.viewMap.set(catKey, filtered);
                    this.completedViews.add(catKey);
                    this.threads = filtered;
                    this.updateSplitPaneLayout();
                    this.renderCategoryTabs();
                    this.renderThreadList();
                    this.saveViewState();
                    return;
                }
                await this.loadCurrentMailbox();
            },

            setQuickTab(tab) {
                this.quickTab = tab;
                this.renderLimit = 80;
                document.querySelectorAll('.qtab-btn').forEach(b => {
                    const on = b.dataset.qtab === tab;
                    b.className = on
                        ? 'qtab-btn px-2 py-0.5 rounded-md font-semibold bg-white dark:bg-slate-700 shadow-2xs'
                        : 'qtab-btn px-2 py-0.5 rounded-md font-medium text-slate-500';
                });
                this.resetListScroll();
                this.renderThreadList();
                this.saveViewState();
            },

            syncSearchClearBtn() {
                const inp = document.getElementById('searchInput');
                const clearBtn = document.getElementById('clearSearchBtn');
                if (!clearBtn) return;
                const hasText = Boolean((inp?.value || '').length > 0 || this.searchQuery);
                clearBtn.classList.toggle('hidden', !hasText);
            },

            syncAdvInputClearBtn(inp) {
                if (!inp?.id) return;
                const btn = document.querySelector(`[data-adv-clear="${CSS.escape(inp.id)}"]`);
                const hasChips = Array.isArray(this.recipChips?.[inp.id]) && this.recipChips[inp.id].length > 0;
                if (btn) btn.classList.toggle('hidden', !((inp.value || '').length || hasChips));
            },

            clearAdvInput(inputId) {
                const inp = document.getElementById(inputId);
                if (!inp) return;
                if (inp.dataset.recipChip) {
                    this.setRecipientFieldValue(inputId, '');
                    this.activateRecipientField(inputId);
                } else {
                    inp.value = '';
                    inp.focus();
                }
                this.syncAdvInputClearBtn(inp);
                document.getElementById('acDropdown')?.classList.add('hidden');
            },

            closeAdvSearchPopover() {
                document.getElementById('advSearchPopover')?.classList.add('hidden');
                document.getElementById('acDropdown')?.classList.add('hidden');
                this.resetAdvSearch();
            },

            syncSearchAttModeButtonUI() {
                const btn = document.getElementById('searchAttModeBtn');
                if (btn) {
                    if (this.searchIncludeAttachments) {
                        btn.className = 'px-1.5 py-0.5 rounded-lg text-[10.5px] font-semibold flex items-center gap-1 transition-colors bg-emerald-600 text-white shadow-2xs shrink-0';
                        btn.innerHTML = '<i class="ph-bold ph-paperclip text-xs"></i><span class="hidden sm:inline">+ Attach</span>';
                        btn.title = 'Attachment Search ON (Searching Mail + Inside Attachments) — Click for Mail Text Only';
                    } else {
                        btn.className = 'px-1.5 py-0.5 rounded-lg text-[10.5px] font-semibold flex items-center gap-1 transition-colors bg-slate-200/80 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white shrink-0';
                        btn.innerHTML = '<i class="ph-bold ph-paperclip text-xs opacity-60"></i><span class="hidden sm:inline">Mail Only</span>';
                        btn.title = 'Attachment Search OFF (Mail Text Only — Excludes words inside attachments) — Click to include attachments';
                    }
                }
                const advAttCb = document.getElementById('asSearchInAtt');
                if (advAttCb) advAttCb.checked = Boolean(this.searchIncludeAttachments);
            },

            async toggleSearchIncludeAttachments() {
                await this.setSearchIncludeAttachments(!this.searchIncludeAttachments);
            },

            async setSearchIncludeAttachments(includeAtt) {
                this.searchIncludeAttachments = Boolean(includeAtt);
                this.prefs.searchIncludeAttachments = this.searchIncludeAttachments;
                this.prefs.searchIncludeAttachmentsV2 = this.searchIncludeAttachments;
                this.savePrefs();
                this.syncSearchAttModeButtonUI();
                const inp = document.getElementById('searchInput');
                if (!document.getElementById('acDropdown')?.classList.contains('hidden') && inp) {
                    this.updateAutocompleteForInput(inp);
                }
                if (this.searchQuery) {
                    this.resetListScroll();
                    await this.loadCurrentMailbox(true);
                } else {
                    this.toast(this.searchIncludeAttachments
                        ? 'Search mode: Mail + Attachments enabled'
                        : 'Search mode: Mail Text Only (attachments excluded)');
                }
            },

            async runSearchWithAttachmentChoice(includeAtt) {
                this._suppressOutsideCloseUntil = Date.now() + 400;
                this.searchIncludeAttachments = Boolean(includeAtt);
                this.prefs.searchIncludeAttachments = this.searchIncludeAttachments;
                this.prefs.searchIncludeAttachmentsV2 = this.searchIncludeAttachments;
                this.savePrefs();
                this.syncSearchAttModeButtonUI();
                document.getElementById('acDropdown')?.classList.add('hidden');
                const inp = document.getElementById('searchInput');
                this.searchQuery = (inp?.value || '').trim();
                if (!this.searchQuery) return;
                if (!this._userChoseSearchSort) this.searchSortBy = 'date';
                this.activeSearchAccounts = this.getDefaultActiveSearchAccounts();
                this.activeKey = null;
                this.completedViews.delete(this.getViewCacheKey());
                document.getElementById('clearSearchBtn')?.classList.remove('hidden');
                this.resetListScroll();
                this.resetReaderScroll();
                await this.loadCurrentMailbox(true);
            },

            openAdvSearchPopover() {
                document.getElementById('acDropdown')?.classList.add('hidden');
                const pop = document.getElementById('advSearchPopover');
                const willOpen = pop ? pop.classList.contains('hidden') : true;
                this.resetAdvSearch();
                if (!willOpen) {
                    this.closeAllPopovers();
                    return;
                }
                this.togglePopover('advSearchPopover');
            },

            async runQuickOperatorSearch(qStr) {
                this._suppressOutsideCloseUntil = Date.now() + 400;
                document.getElementById('acDropdown')?.classList.add('hidden');
                const inp = document.getElementById('searchInput');
                if (inp) inp.value = qStr;
                this.searchQuery = qStr.trim();
                this.activeSearchAccounts = this.getDefaultActiveSearchAccounts();
                this.activeKey = null;
                document.getElementById('clearSearchBtn')?.classList.toggle('hidden', !this.searchQuery);
                this.resetListScroll();
                this.resetReaderScroll();
                await this.loadCurrentMailbox(true);
            },

            async toggleSearchAccountScope() {
                if (this.accounts.length <= 1) return;
                const curTargets = this.getSearchTargetAccounts();
                if (curTargets.length > 1) {
                    const fallbackSingle = (this.accountScope && this.accountScope !== 'ALL')
                        ? this.accountScope
                        : ((this.prefs.lastSingleAccount && this.accounts.some(a => a.email === this.prefs.lastSingleAccount))
                            ? this.prefs.lastSingleAccount
                            : this.accounts[0].email);
                    this.activeSearchAccounts = [fallbackSingle];
                } else {
                    this.activeSearchAccounts = ['ALL'];
                }
                this.resetListScroll();
                await this.loadCurrentMailbox(true);
            },

            async setSearchSort(mode) {
                this.searchSortBy = mode === 'older' ? 'older' : 'date';
                this._userChoseSearchSort = true;
                this.threads = this.sortSearchResults(this.threads);
                this.resetListScroll();
                this.renderAll();
                if (this.searchSortBy === 'older' && this.searchQuery && this._searchHasOlderPages) {
                    await this.ensureOldestSearchPagesLoaded?.();
                }
            },

            async setSearchPrecision(exact) {
                this.searchExactMatch = Boolean(exact);
                this.searchFallbackUsed = false;
                const exactCb = document.getElementById('asExactWord');
                if (exactCb) exactCb.checked = this.searchExactMatch;
                this.resetListScroll();
                await this.loadCurrentMailbox(true);
            },

            async setSearchPlace(placeMode) {
                this.searchScopeMode = placeMode;
                this.resetListScroll();
                await this.loadCurrentMailbox(true);
            },

            async runSearchForm(e) {
                e.preventDefault();
                document.getElementById('acDropdown')?.classList.add('hidden');
                this.searchQuery = document.getElementById('searchInput').value.trim();
                this.activeKey = null;
                if (this.quickTab !== 'all') this.setQuickTab('all');
                document.getElementById('clearSearchBtn').classList.toggle('hidden', !this.searchQuery);
                this.closeAllPopovers();
                this.resetListScroll();
                this.resetReaderScroll();
                if (!this.searchQuery) {
                    await this.loadCurrentMailbox();
                    return;
                }
                if (!this.searchScopeMode) this.searchScopeMode = 'anywhere';
                if (!this._userChoseSearchSort) this.searchSortBy = 'date';
                this.activeSearchAccounts = this.getDefaultActiveSearchAccounts();
                this.completedViews.delete(this.getViewCacheKey());
                await this.loadCurrentMailbox(true);
            },

            async clearSearch() {
                const hadActiveSearch = Boolean(this.searchQuery);
                this.searchQuery = '';
                this.searchFallbackUsed = false;
                this.searchSortBy = 'date';
                this._userChoseSearchSort = false;
                this.activeSearchAccounts = [];
                if (this._preSearchAccountScope && this.accounts.some(a => a.email === this._preSearchAccountScope)) {
                    this.accountScope = this._preSearchAccountScope;
                    this._preSearchAccountScope = null;
                }
                const sInp = document.getElementById('searchInput');
                if (sInp) sInp.value = '';
                this.syncSearchClearBtn();
                document.getElementById('acDropdown')?.classList.add('hidden');
                this.resetAdvSearch();
                if (!hadActiveSearch) {
                    sInp?.focus();
                    return;
                }
                this.activeKey = null;
                this.resetListScroll();
                this.resetReaderScroll();
                await this.loadCurrentMailbox();
            },

            syncAdvChipHighlights() {
                this.advSelectedChips = this.advSelectedChips || new Set();
                const unreadOn = Boolean(document.getElementById('asUnread')?.checked);
                const attOn = Boolean(document.getElementById('asAtt')?.checked);
                const starredOn = this.advSelectedChips.has('is:starred');
                const impOn = this.advSelectedChips.has('is:important');
                const last7dOn = document.getElementById('asDateWithin')?.value === '7d';
                const larger5MOn = document.getElementById('asSizeOp')?.value === 'larger'
                    && document.getElementById('asSizeVal')?.value.trim() === '5'
                    && document.getElementById('asSizeUnit')?.value === 'M';

                const stateMap = {
                    'is:unread': unreadOn,
                    'has:attachment': attOn,
                    'is:starred': starredOn,
                    'is:important': impOn,
                    'newer_than:7d': last7dOn,
                    'larger:5M': larger5MOn
                };

                document.querySelectorAll('[data-adv-chip]').forEach(btn => {
                    const key = btn.dataset.advChip;
                    const active = Boolean(stateMap[key]);
                    btn.className = active
                        ? 'px-2.5 py-1 rounded-full bg-brand-600 text-white font-semibold shadow-2xs transition-colors'
                        : 'px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-brand-50 dark:hover:bg-slate-700 font-medium transition-colors';
                });
            },

            quickChip(op) {
                this.advSelectedChips = this.advSelectedChips || new Set();
                if (op === 'is:unread') {
                    const cb = document.getElementById('asUnread');
                    if (cb) cb.checked = !cb.checked;
                } else if (op === 'has:attachment') {
                    const cb = document.getElementById('asAtt');
                    if (cb) cb.checked = !cb.checked;
                } else if (op === 'is:starred' || op === 'is:important') {
                    if (this.advSelectedChips.has(op)) this.advSelectedChips.delete(op);
                    else this.advSelectedChips.add(op);
                } else if (op === 'newer_than:7d') {
                    const sel = document.getElementById('asDateWithin');
                    if (sel) sel.value = sel.value === '7d' ? '' : '7d';
                } else if (op === 'larger:5M') {
                    const opEl = document.getElementById('asSizeOp');
                    const valEl = document.getElementById('asSizeVal');
                    const unitEl = document.getElementById('asSizeUnit');
                    if (opEl && valEl && unitEl) {
                        const isCurrently5M = opEl.value === 'larger' && valEl.value.trim() === '5' && unitEl.value === 'M';
                        if (isCurrently5M) {
                            valEl.value = '';
                        } else {
                            opEl.value = 'larger';
                            valEl.value = '5';
                            unitEl.value = 'M';
                        }
                    }
                }
                this.syncAdvChipHighlights();
            },

            resetAdvSearch() {
                this.advSelectedChips = new Set();
                this.searchSelectedAccounts = this.getDefaultAdvSearchAccounts();
                ['asFrom', 'asTo'].forEach(id => {
                    this.setRecipientFieldValue(id, '');
                    const el = document.getElementById(id);
                    if (el) this.syncAdvInputClearBtn(el);
                });
                ['asSubject', 'asHas', 'asNot', 'asFilename', 'asSizeVal', 'asDateWithin', 'asDateAfter', 'asDateBefore'].forEach(id => {
                    const el = document.getElementById(id);
                    if (el) {
                        el.value = '';
                        this.syncAdvInputClearBtn(el);
                    }
                });
                const scopeEl = document.getElementById('asScope');
                if (scopeEl) scopeEl.value = 'in:anywhere';
                const exactEl = document.getElementById('asExactWord');
                if (exactEl) exactEl.checked = false;
                const searchInAttEl = document.getElementById('asSearchInAtt');
                if (searchInAttEl) searchInAttEl.checked = Boolean(this.searchIncludeAttachments);
                const attEl = document.getElementById('asAtt');
                const unreadEl = document.getElementById('asUnread');
                if (attEl) attEl.checked = false;
                if (unreadEl) unreadEl.checked = false;
                this.renderScopeDropdownInSearch();
                this.syncAdvChipHighlights();
            },

            formatAdvAddressClause(op, rawVal) {
                const trimmed = (rawVal || '').trim();
                if (!trimmed) return '';
                const extracted = extractEmailsFromHeader(trimmed);
                const tokens = extracted.length
                    ? extracted.map(x => x.email)
                    : trimmed.split(/[,;]+/).map(s => s.trim()).filter(Boolean);
                if (tokens.length === 1) {
                    return tokens[0].includes(' ') ? `${op}:("${tokens[0].replace(/"/g, '')}")` : `${op}:${tokens[0]}`;
                }
                if (tokens.length > 1) {
                    return `${op}:(${tokens.map(t => t.includes(' ') ? `"${t.replace(/"/g, '')}"` : t).join(' OR ')})`;
                }
                return '';
            },

            async applyAdvSearch() {
                this.advSelectedChips = this.advSelectedChips || new Set();
                const parts = [];
                const scope = document.getElementById('asScope')?.value || 'in:anywhere';
                const chosenAccs = (Array.isArray(this.searchSelectedAccounts) && this.searchSelectedAccounts.length > 0)
                    ? [...this.searchSelectedAccounts]
                    : ['ALL'];

                const exactWordChecked = Boolean(document.getElementById('asExactWord')?.checked);
                this.searchExactMatch = exactWordChecked;
                const searchInAttChecked = Boolean(document.getElementById('asSearchInAtt')?.checked) || Boolean(document.getElementById('asFilename')?.value?.trim());
                this.searchIncludeAttachments = searchInAttChecked;
                this.prefs.searchIncludeAttachments = this.searchIncludeAttachments;
                this.prefs.searchIncludeAttachmentsV2 = this.searchIncludeAttachments;
                this.savePrefs();
                this.syncSearchAttModeButtonUI();

                if (scope === 'in:anywhere') {
                    this.searchScopeMode = 'anywhere';
                } else if (scope === '-in:spam -in:trash') {
                    this.searchScopeMode = 'nospamtrash';
                } else {
                    this.searchScopeMode = 'anywhere';
                    parts.push(scope);
                }

                const fv = (id) => (document.getElementById(id)?.value || '').trim();

                this.commitPendingRecipientInput?.('asFrom');
                this.commitPendingRecipientInput?.('asTo');
                const fromClause = this.formatAdvAddressClause('from', this.getRecipientFieldValue('asFrom'));
                const toClause = this.formatAdvAddressClause('to', this.getRecipientFieldValue('asTo'));
                if (fromClause) parts.push(fromClause);
                if (toClause) parts.push(toClause);
                if (fv('asSubject')) parts.push(`subject:(${fv('asSubject')})`);
                if (fv('asFilename')) {
                    const fnVal = fv('asFilename');
                    parts.push(fnVal.includes(' ') ? `filename:"${fnVal.replace(/"/g, '')}"` : `filename:${fnVal}`);
                }

                const hasWordsRaw = fv('asHas');
                if (hasWordsRaw) {
                    const tokens = hasWordsRaw.match(/"[^"]+"|\S+/g) || [hasWordsRaw];
                    tokens.forEach(tok => parts.push(tok));
                }

                if (fv('asNot')) {
                    const notTokens = fv('asNot').match(/"[^"]+"|\S+/g) || [];
                    notTokens.filter(Boolean).forEach(w => parts.push(w.startsWith('-') ? w : `-${w}`));
                }
                if (fv('asSizeVal')) parts.push(`${document.getElementById('asSizeOp').value}:${fv('asSizeVal')}${document.getElementById('asSizeUnit').value}`);
                if (fv('asDateWithin')) parts.push(`newer_than:${fv('asDateWithin')}`);
                if (fv('asDateAfter')) parts.push(`after:${fv('asDateAfter').replace(/-/g, '/')}`);
                if (fv('asDateBefore')) parts.push(`before:${fv('asDateBefore').replace(/-/g, '/')}`);
                if (document.getElementById('asAtt')?.checked) parts.push('has:attachment');
                if (document.getElementById('asUnread')?.checked) parts.push('is:unread');
                if (this.advSelectedChips.has('is:starred')) parts.push('is:starred');
                if (this.advSelectedChips.has('is:important')) parts.push('is:important');

                // If user only selected a specific folder scope (e.g. Sent or Spam) without other criteria, run that scope query cleanly
                if (!parts.length && scope === '-in:spam -in:trash') {
                    parts.push('-in:spam -in:trash');
                } else if (!parts.length && scope === 'in:anywhere') {
                    this.toast('Enter at least one word or filter criterion to search');
                    return;
                }

                this.searchQuery = parts.join(' ').trim();
                if (!this._userChoseSearchSort) this.searchSortBy = 'date';
                this.activeSearchAccounts = chosenAccs;
                this.activeKey = null;
                this.completedViews.delete(this.getViewCacheKey());
                if (this.quickTab !== 'all') this.setQuickTab('all');
                document.getElementById('searchInput').value = this.searchQuery;
                document.getElementById('clearSearchBtn').classList.toggle('hidden', !this.searchQuery);
                document.getElementById('acDropdown')?.classList.add('hidden');
                this.resetAdvSearch();
                this.closeAllPopovers();
                this.resetListScroll();
                this.resetReaderScroll();
                await this.loadCurrentMailbox(true);
            },

};
