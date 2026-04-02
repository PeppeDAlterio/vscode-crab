// @ts-nocheck

(function () {
  // @ts-ignore
  const vscode = acquireVsCodeApi();

  const docFilenameEl = document.getElementById('doc-filename');
  const modelSelectEl = document.getElementById('model-select');
  const effortSelectEl = document.getElementById('effort-select');
  const generalMessagesEl = document.getElementById('general-messages');
  const generalTextarea = document.getElementById('general-textarea');
  const generalSendBtn = document.getElementById('general-send-btn');
  const commentsSection = document.getElementById('comments-section');
  const pendingCommentsEl = document.getElementById('pending-comments');
  const submitCommentsBtn = document.getElementById('submit-comments-btn');

  /** @type {Array<object>} */
  let generalMessages = [];

  /** @type {string|null} current document URI */
  let currentDocumentUri = null;

  /** @type {string|null} current document filename */
  let currentFileName = null;

  /** @type {string|null} streaming partial content */
  let streamingContent = null;

  /** @type {Record<string, Set<string>>} per-document applied edit IDs */
  const appliedEditsPerDoc = {};

  /** returns the applied edits set for the current document */
  function getAppliedEdits() {
    if (!currentDocumentUri) return new Set();
    if (!appliedEditsPerDoc[currentDocumentUri]) {
      appliedEditsPerDoc[currentDocumentUri] = new Set();
    }
    return appliedEditsPerDoc[currentDocumentUri];
  }

  // --- Edit block parser ---
  const OPEN_FENCE = /^```crab-edit\s*$/;
  const CLOSE_FENCE = /^```\s*$/;

  /**
   * Parse SEARCH/REPLACE markers from raw edit block content.
   * @param {string} content
   * @returns {{searchText: string, replaceText: string, isDelta: boolean}}
   */
  function parseDeltaContent(content) {
    const lines = content.split('\n');
    let state = 'before'; // before | search | replace | done
    const searchLines = [];
    const replaceLines = [];

    for (const line of lines) {
      if (state === 'before') {
        if (line.trim() === '<<<SEARCH') state = 'search';
      } else if (state === 'search') {
        if (line.trim() === '===') state = 'replace';
        else searchLines.push(line);
      } else if (state === 'replace') {
        if (line.trim() === '>>>REPLACE') state = 'done';
        else replaceLines.push(line);
      }
      if (state === 'done') break;
    }

    if (state === 'done' || (state === 'replace' && (searchLines.length > 0 || replaceLines.length > 0))) {
      return { searchText: searchLines.join('\n'), replaceText: replaceLines.join('\n'), isDelta: true };
    }
    return { searchText: '', replaceText: '', isDelta: false };
  }

  /**
   * @param {string} text
   * @returns {Array<{id: string, content: string, searchText: string, replaceText: string, startOffset: number, endOffset: number, isComplete: boolean, isDelta: boolean}>}
   */
  function parseEditBlocks(text) {
    const blocks = [];
    const lines = text.split('\n');
    let offset = 0;
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (OPEN_FENCE.test(line)) {
        const startOffset = offset;
        const contentLines = [];
        i++;
        offset += line.length + 1;
        let closed = false;
        while (i < lines.length) {
          const inner = lines[i];
          if (CLOSE_FENCE.test(inner)) {
            closed = true;
            offset += inner.length + 1;
            i++;
            break;
          }
          contentLines.push(inner);
          offset += inner.length + 1;
          i++;
        }
        const content = contentLines.join('\n');
        const delta = parseDeltaContent(content);
        blocks.push({
          id: 'edit-' + startOffset,
          content,
          searchText: delta.searchText,
          replaceText: delta.replaceText,
          startOffset,
          endOffset: offset,
          isComplete: closed,
          isDelta: delta.isDelta,
        });
      } else {
        offset += line.length + 1;
        i++;
      }
    }
    return blocks;
  }

  /**
   * Render message content, replacing crab-edit blocks with styled previews.
   * @param {string} content
   * @returns {HTMLElement}
   */
  function renderMessageContent(content) {
    const container = document.createElement('div');
    const blocks = parseEditBlocks(content);

    if (blocks.length === 0) {
      container.textContent = content;
      return container;
    }

    let lastEnd = 0;
    const totalBlocks = blocks.length;

    for (let blockIdx = 0; blockIdx < blocks.length; blockIdx++) {
      const block = blocks[blockIdx];

      // Prose before this block
      const proseBefore = content.slice(lastEnd, block.startOffset).trim();
      if (proseBefore) {
        const proseEl = document.createElement('div');
        proseEl.className = 'prose-segment';
        proseEl.textContent = proseBefore;
        container.appendChild(proseEl);
      }

      // Edit block
      const editEl = document.createElement('div');
      editEl.className = 'edit-block' + (getAppliedEdits().has(block.id) ? ' applied' : '');
      editEl.dataset.editId = block.id;

      const header = document.createElement('div');
      header.className = 'edit-block-header';
      header.textContent = totalBlocks > 1
        ? `Proposed Edit ${blockIdx + 1} of ${totalBlocks}`
        : 'Proposed Edit';
      editEl.appendChild(header);

      const isApplied = getAppliedEdits().has(block.id);

      if (block.isDelta) {
        // --- Delta edit: show search (read-only) + replace (editable) ---
        const searchSection = document.createElement('div');
        searchSection.className = 'edit-search-section';
        const searchLabel = document.createElement('div');
        searchLabel.className = 'edit-section-label';
        searchLabel.textContent = 'Find';
        searchSection.appendChild(searchLabel);
        const searchPre = document.createElement('pre');
        const searchCode = document.createElement('code');
        searchCode.textContent = block.searchText;
        searchPre.appendChild(searchCode);
        searchSection.appendChild(searchPre);
        editEl.appendChild(searchSection);

        const replaceSection = document.createElement('div');
        replaceSection.className = 'edit-replace-section';
        const replaceLabel = document.createElement('div');
        replaceLabel.className = 'edit-section-label';
        replaceLabel.textContent = 'Replace';
        replaceSection.appendChild(replaceLabel);

        if (block.isComplete && !isApplied) {
          const editTextarea = document.createElement('textarea');
          editTextarea.className = 'edit-textarea';
          editTextarea.value = block.replaceText;
          editTextarea.spellcheck = false;
          editTextarea.addEventListener('input', () => {
            editTextarea.style.height = 'auto';
            editTextarea.style.height = editTextarea.scrollHeight + 'px';
          });
          replaceSection.appendChild(editTextarea);
          editEl.appendChild(replaceSection);

          // Button row: Apply + Refine
          const buttonRow = document.createElement('div');
          buttonRow.className = 'edit-button-row';

          const applyBtn = document.createElement('button');
          applyBtn.className = 'apply-btn';
          applyBtn.textContent = 'Apply';
          applyBtn.addEventListener('click', () => {
            applyBtn.disabled = true;
            applyBtn.textContent = 'Applying\u2026';
            vscode.postMessage({
              type: 'applyEdit',
              editId: block.id,
              content: editTextarea.value,
              searchText: block.searchText,
              replaceText: editTextarea.value,
              isDelta: true,
              commentId: null,
            });
          });
          buttonRow.appendChild(applyBtn);

          const refineBtn = document.createElement('button');
          refineBtn.className = 'refine-btn';
          refineBtn.textContent = 'Refine';
          refineBtn.addEventListener('click', () => {
            refineBtn.disabled = true;
            refineBtn.textContent = 'Refining\u2026';
            vscode.postMessage({
              type: 'refineEdit',
              editId: block.id,
              originalReplace: block.replaceText,
              userModifiedReplace: editTextarea.value,
            });
          });
          buttonRow.appendChild(refineBtn);

          editEl.appendChild(buttonRow);
        } else {
          const replacePre = document.createElement('pre');
          const replaceCode = document.createElement('code');
          replaceCode.textContent = block.replaceText;
          replacePre.appendChild(replaceCode);
          replaceSection.appendChild(replacePre);
          editEl.appendChild(replaceSection);

          if (isApplied) {
            const badge = document.createElement('span');
            badge.className = 'applied-badge';
            badge.textContent = 'Applied \u2713';
            editEl.appendChild(badge);
          } else {
            const applyBtn = document.createElement('button');
            applyBtn.className = 'apply-btn';
            applyBtn.textContent = 'Apply';
            applyBtn.disabled = true;
            applyBtn.title = 'Waiting for response to complete...';
            editEl.appendChild(applyBtn);
          }
        }
      } else {
        // --- Legacy full-document edit block ---
        const codeWrap = document.createElement('div');
        codeWrap.className = 'edit-block-content';

        if (block.isComplete && !isApplied) {
          const editTextarea = document.createElement('textarea');
          editTextarea.className = 'edit-textarea';
          editTextarea.value = block.content;
          editTextarea.spellcheck = false;
          editTextarea.addEventListener('input', () => {
            editTextarea.style.height = 'auto';
            editTextarea.style.height = editTextarea.scrollHeight + 'px';
          });
          codeWrap.appendChild(editTextarea);
          editEl.appendChild(codeWrap);

          const buttonRow = document.createElement('div');
          buttonRow.className = 'edit-button-row';

          const applyBtn = document.createElement('button');
          applyBtn.className = 'apply-btn';
          applyBtn.textContent = 'Apply';
          applyBtn.addEventListener('click', () => {
            applyBtn.disabled = true;
            applyBtn.textContent = 'Applying\u2026';
            vscode.postMessage({
              type: 'applyEdit',
              editId: block.id,
              content: editTextarea.value,
              isDelta: false,
              commentId: null,
            });
          });
          buttonRow.appendChild(applyBtn);

          const refineBtn = document.createElement('button');
          refineBtn.className = 'refine-btn';
          refineBtn.textContent = 'Refine';
          refineBtn.addEventListener('click', () => {
            refineBtn.disabled = true;
            refineBtn.textContent = 'Refining\u2026';
            vscode.postMessage({
              type: 'refineEdit',
              editId: block.id,
              originalReplace: block.content,
              userModifiedReplace: editTextarea.value,
            });
          });
          buttonRow.appendChild(refineBtn);

          editEl.appendChild(buttonRow);
        } else {
          const pre = document.createElement('pre');
          const code = document.createElement('code');
          code.textContent = block.content;
          pre.appendChild(code);
          codeWrap.appendChild(pre);
          editEl.appendChild(codeWrap);

          if (isApplied) {
            const badge = document.createElement('span');
            badge.className = 'applied-badge';
            badge.textContent = 'Applied \u2713';
            editEl.appendChild(badge);
          } else {
            const applyBtn = document.createElement('button');
            applyBtn.className = 'apply-btn';
            applyBtn.textContent = 'Apply';
            applyBtn.disabled = true;
            applyBtn.title = 'Waiting for response to complete...';
            editEl.appendChild(applyBtn);
          }
        }
      }

      container.appendChild(editEl);
      lastEnd = block.endOffset;
    }

    // Apply All button when multiple unapplied blocks
    const unappliedBlocks = blocks.filter(b => b.isComplete && b.isDelta && !getAppliedEdits().has(b.id));
    if (unappliedBlocks.length > 1) {
      const applyAllBtn = document.createElement('button');
      applyAllBtn.className = 'apply-all-btn';
      applyAllBtn.textContent = `Apply All (${unappliedBlocks.length})`;
      applyAllBtn.addEventListener('click', () => {
        applyAllBtn.disabled = true;
        applyAllBtn.textContent = 'Applying All\u2026';
        // Collect current textarea values for each block
        const edits = unappliedBlocks.map(b => {
          const editEl = container.querySelector(`[data-edit-id="${b.id}"]`);
          const ta = editEl ? editEl.querySelector('.edit-textarea') : null;
          return {
            editId: b.id,
            searchText: b.searchText,
            replaceText: ta ? ta.value : b.replaceText,
          };
        });
        vscode.postMessage({ type: 'applyAllEdits', edits });
      });
      container.appendChild(applyAllBtn);
    }

    // Prose after last block
    const proseAfter = content.slice(lastEnd).trim();
    if (proseAfter) {
      const proseEl = document.createElement('div');
      proseEl.className = 'prose-segment';
      proseEl.textContent = proseAfter;
      container.appendChild(proseEl);
    }

    return container;
  }

  // Restore persisted state
  const previousState = vscode.getState();
  if (previousState) {
    if (previousState.generalMessages) {
      generalMessages = previousState.generalMessages;
    }
    renderGeneralMessages();
  }

  // Signal ready
  vscode.postMessage({ type: 'ready' });

  // --- General chat input ---
  if (generalTextarea && generalSendBtn) {
    generalTextarea.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendGeneralMessage();
      }
    });
    generalSendBtn.addEventListener('click', () => {
      sendGeneralMessage();
    });
  }

  // --- Submit comments button ---
  if (submitCommentsBtn) {
    submitCommentsBtn.addEventListener('click', () => {
      submitCommentsBtn.disabled = true;
      submitCommentsBtn.textContent = 'Submitting\u2026';
      vscode.postMessage({ type: 'submitComments' });
    });
  }

  // --- Model selector ---
  function sendModelConfig() {
    if (!modelSelectEl || !effortSelectEl) return;
    vscode.postMessage({
      type: 'setModelConfig',
      config: {
        modelAlias: modelSelectEl.value,
        effort: effortSelectEl.value,
      },
    });
  }
  if (modelSelectEl) modelSelectEl.addEventListener('change', sendModelConfig);
  if (effortSelectEl) effortSelectEl.addEventListener('change', sendModelConfig);

  function sendGeneralMessage() {
    const content = generalTextarea.value.trim();
    if (!content) return;
    generalTextarea.value = '';

    const optimisticMsg = {
      id: '__pending_' + Date.now(),
      role: 'user',
      content,
      timestamp: Date.now(),
    };
    generalMessages.push(optimisticMsg);
    persistState();
    renderGeneralMessages();

    vscode.postMessage({ type: 'sendGeneralMessage', content });
  }

  function renderGeneralMessages() {
    if (!generalMessagesEl) return;
    generalMessagesEl.innerHTML = '';
    for (const msg of generalMessages) {
      const msgEl = document.createElement('div');
      msgEl.className = `message ${msg.role}`;
      if (msg.role === 'assistant') {
        msgEl.appendChild(renderMessageContent(msg.content));
      } else {
        msgEl.textContent = msg.content;
      }
      generalMessagesEl.appendChild(msgEl);
    }
    // Show streaming indicator
    if (streamingContent !== null) {
      const streamEl = document.createElement('div');
      streamEl.className = 'message assistant streaming';
      if (streamingContent) {
        streamEl.appendChild(renderMessageContent(streamingContent));
      } else {
        streamEl.textContent = '\u2026';
      }
      generalMessagesEl.appendChild(streamEl);
    }
    generalMessagesEl.scrollTop = generalMessagesEl.scrollHeight;

    // Auto-size edit textareas after render
    requestAnimationFrame(() => {
      generalMessagesEl.querySelectorAll('.edit-textarea').forEach((/** @type {HTMLTextAreaElement} */ ta) => {
        ta.style.height = 'auto';
        ta.style.height = ta.scrollHeight + 'px';
      });
    });
  }

  // --- Pending comments list ---

  /**
   * @param {Array<object>} comments
   */
  function renderPendingComments(comments) {
    if (!pendingCommentsEl || !commentsSection || !submitCommentsBtn) return;

    if (comments.length === 0) {
      commentsSection.classList.add('hidden');
      return;
    }

    commentsSection.classList.remove('hidden');
    submitCommentsBtn.textContent = `Submit Comments (${comments.length})`;
    submitCommentsBtn.disabled = false;

    pendingCommentsEl.innerHTML = '';

    // Sort by creation time (oldest first)
    const sorted = [...comments].sort((a, b) => a.createdAt - b.createdAt);

    for (const comment of sorted) {
      const item = createCommentItem(comment);
      pendingCommentsEl.appendChild(item);
    }
  }

  /**
   * @param {object} comment
   * @returns {HTMLElement}
   */
  function createCommentItem(comment) {
    const item = document.createElement('div');
    item.className = 'comment-item';

    const startLine = comment.range.startLine + 1;
    const endLine = comment.range.endLine + 1;
    const lineLabel = startLine === endLine ? `Line ${startLine}` : `Lines ${startLine}-${endLine}`;

    // Header
    const header = document.createElement('div');
    header.className = 'comment-item-header';

    const anchor = document.createElement('span');
    anchor.className = 'anchor-preview';
    anchor.textContent = lineLabel;
    anchor.addEventListener('click', () => {
      vscode.postMessage({ type: 'navigateToAnchor', commentId: comment.id });
    });

    const removeBtn = document.createElement('button');
    removeBtn.className = 'remove-btn';
    removeBtn.textContent = '\u00d7';
    removeBtn.title = 'Remove comment';
    removeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      vscode.postMessage({ type: 'removeComment', commentId: comment.id });
    });

    header.appendChild(anchor);
    header.appendChild(removeBtn);
    item.appendChild(header);

    // Selected text preview
    const selectedText = document.createElement('div');
    selectedText.className = 'comment-selected-text';
    selectedText.textContent = comment.selectedText;
    item.appendChild(selectedText);

    // Editable comment text
    const textarea = document.createElement('textarea');
    textarea.className = 'comment-text';
    textarea.value = comment.userComment;
    textarea.placeholder = 'Add a comment...';
    textarea.rows = 1;
    textarea.addEventListener('input', () => {
      textarea.style.height = 'auto';
      textarea.style.height = textarea.scrollHeight + 'px';
    });
    textarea.addEventListener('blur', () => {
      if (textarea.value !== comment.userComment) {
        vscode.postMessage({
          type: 'updateComment',
          commentId: comment.id,
          userComment: textarea.value,
        });
      }
    });
    item.appendChild(textarea);

    // Auto-size after render
    requestAnimationFrame(() => {
      textarea.style.height = 'auto';
      textarea.style.height = textarea.scrollHeight + 'px';
    });

    return item;
  }

  // --- Listen for messages from extension ---
  window.addEventListener('message', (event) => {
    const msg = event.data;
    switch (msg.type) {
      case 'pendingComments':
        renderPendingComments(msg.comments || []);
        break;

      case 'assistantStreaming':
        streamingContent = msg.partialContent;
        renderGeneralMessages();
        break;

      case 'allGeneralMessages':
        generalMessages = msg.messages || [];
        persistState();
        renderGeneralMessages();
        break;

      case 'generalReply':
        {
          streamingContent = null;
          const alreadyExists = generalMessages.some(m => m.id === msg.message.id);
          if (!alreadyExists) {
            generalMessages.push(msg.message);
          }
          persistState();
          renderGeneralMessages();
        }
        break;

      case 'error':
        {
          streamingContent = null;
          generalMessages.push({
            id: '__error_' + Date.now(),
            role: 'error',
            content: msg.message,
            timestamp: Date.now(),
          });
          persistState();
          renderGeneralMessages();
          // Re-enable submit button if it was disabled
          if (submitCommentsBtn) {
            submitCommentsBtn.disabled = false;
            // Re-read count from current state
            const currentCount = pendingCommentsEl ? pendingCommentsEl.children.length : 0;
            submitCommentsBtn.textContent = `Submit Comments (${currentCount})`;
          }
        }
        break;

      case 'documentChanged':
        currentDocumentUri = msg.uri;
        currentFileName = msg.fileName;
        updateDocumentHeader();
        break;

      case 'availableModels':
        if (modelSelectEl && msg.models) {
          modelSelectEl.innerHTML = '';
          for (const m of msg.models) {
            const opt = document.createElement('option');
            opt.value = m.alias;
            opt.textContent = m.displayLabel;
            modelSelectEl.appendChild(opt);
          }
          // Restore current selection if we have one
          if (modelSelectEl.dataset.pendingValue) {
            modelSelectEl.value = modelSelectEl.dataset.pendingValue;
            delete modelSelectEl.dataset.pendingValue;
          }
        }
        break;

      case 'modelConfig':
        if (msg.config) {
          if (modelSelectEl) {
            if (modelSelectEl.options.length > 0) {
              modelSelectEl.value = msg.config.modelAlias;
            } else {
              modelSelectEl.dataset.pendingValue = msg.config.modelAlias;
            }
          }
          if (effortSelectEl) {
            effortSelectEl.value = msg.config.effort;
          }
        }
        break;

      case 'applyEditResult':
        {
          const editEl = document.querySelector(`[data-edit-id="${msg.editId}"]`);
          if (editEl) {
            if (msg.success) {
              getAppliedEdits().add(msg.editId);
              editEl.classList.add('applied');
              // Remove button row (contains Apply + Refine)
              const buttonRow = editEl.querySelector('.edit-button-row');
              if (buttonRow) buttonRow.remove();
              // Also remove standalone apply button (legacy/streaming blocks)
              const standaloneBtn = editEl.querySelector('.apply-btn');
              if (standaloneBtn) standaloneBtn.remove();
              // Replace textarea with read-only pre/code
              const ta = editEl.querySelector('.edit-textarea');
              if (ta) {
                const parent = ta.parentElement;
                const pre = document.createElement('pre');
                const code = document.createElement('code');
                code.textContent = ta.value;
                pre.appendChild(code);
                ta.remove();
                if (parent) parent.appendChild(pre);
              }
              const badge = document.createElement('span');
              badge.className = 'applied-badge';
              badge.textContent = 'Applied \u2713';
              editEl.appendChild(badge);
            } else {
              const btn = editEl.querySelector('.apply-btn');
              if (btn) {
                btn.disabled = false;
                btn.textContent = 'Apply';
                btn.title = msg.error || 'Failed to apply';
              }
              const refBtn = editEl.querySelector('.refine-btn');
              if (refBtn) {
                refBtn.disabled = false;
                refBtn.textContent = 'Refine';
              }
            }
          }
        }
        break;
    }
  });

  function updateDocumentHeader() {
    if (!docFilenameEl) return;
    if (currentFileName) {
      docFilenameEl.textContent = currentFileName;
    } else {
      docFilenameEl.textContent = 'No document';
    }
  }

  function persistState() {
    vscode.setState({ generalMessages, currentDocumentUri });
  }
})();
