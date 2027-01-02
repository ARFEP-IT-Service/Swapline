// Brücke zwischen Oberfläche (src/renderer, unverändert) und Hauptprozess in Rust: dasselbe window.api wie src/preload.js
// unter Electron. Alle Anfragen gehen über einen einzigen Befehl „ipc“ (Kanal + Argumente) – der Hauptprozess prüft jeden
// Kanal selbst; Ereignisse kommen über das Ereignissystem von Tauri. Wird vor jeder Seite eingefügt.
(() => {
  'use strict';
  if (window.api || window.pairConfirm) return;
  const T = () => window.__TAURI__;
  const call = (ch, ...args) => T().core.invoke('ipc', { ch, args });
  const invoke = (ch, arg) => (arg === undefined ? call(ch) : call(ch, arg));
  const on = name => cb => { T().event.listen(name, e => cb(e.payload)); };
  // Datei-Drop: Tauri liefert die Pfade der abgelegten Dateien – die Oberfläche fragt sie je Datei (Name) ab
  const dropped = [];
  const listenDrop = () => {
    if (!T()?.event) return setTimeout(listenDrop, 50);
    T().event.listen('tauri://drag-drop', e => {
      for (const p of e.payload?.paths || []) dropped.push(p);
      while (dropped.length > 50) dropped.shift();
    });
  };
  if (location.pathname.endsWith('pair-confirm.html')) {
    window.pairConfirm = { info: () => call('pairc:info'), answer: a => call('pairc:answer', a) };
    return;
  }
  listenDrop();
  window.api = {
    getStore: () => invoke('store:get'),
    ollama: { // Modelle laden und löschen (nur an diesem PC)
      list: () => invoke('ollama:list'), pull: name => invoke('ollama:pull', name),
      cancel: () => invoke('ollama:cancel'), remove: name => invoke('ollama:delete', name),
    },
    profiles: {
      add: data => invoke('profiles:add', data),
      update: (id, patch) => invoke('profiles:update', { id, patch }),
      remove: id => invoke('profiles:remove', id),
      setActive: id => invoke('profiles:setActive', id),
      status: id => invoke('profiles:status', id),
      models: (id, refresh = false) => invoke('profiles:models', { id, refresh }),
      login: id => invoke('profiles:login', id),
      loginConsole: id => invoke('profiles:loginConsole', id),
      tokenSet: (id, token) => invoke('profiles:tokenSet', { id, token }),
      tokenClear: id => invoke('profiles:tokenClear', id),
      tokenCreate: id => invoke('profiles:tokenCreate', id),
      loginCancel: id => invoke('profiles:loginCancel', id),
      logout: id => invoke('profiles:logout', id),
      openTerminal: (id, cwd) => invoke('profiles:openTerminal', { id, cwd }),
    },
    favorites: { add: () => invoke('favorites:add'), remove: p => invoke('favorites:remove', p) },
    projects: {
      add: data => invoke('projects:add', data),
      update: (id, patch) => invoke('projects:update', { id, patch }),
      remove: id => invoke('projects:remove', id),
      setActive: id => invoke('projects:setActive', id),
      reorder: ids => invoke('projects:reorder', ids),
      pickIcon: () => invoke('projects:pickIcon'),
      groupAdd: data => invoke('projects:groupAdd', data),
      groupUpdate: (id, patch) => invoke('projects:groupUpdate', { id, patch }),
      groupRemove: id => invoke('projects:groupRemove', id),
    },
    pickFolder: () => invoke('dialog:pickFolder'),
    setSettings: patch => invoke('settings:set', patch),
    pickClaude: () => invoke('settings:pickClaude'),
    resetBypassWarning: () => invoke('settings:resetBypassWarning'),
    history: {
      list: profileId => invoke('history:list', profileId),
      loadSession: data => invoke('history:loadSession', data),
      search: (profileId, query) => invoke('history:search', { profileId, query }),
    },
    backup: {
      info: () => call('backup:info'), set: on => call('backup:set', on), pick: () => call('backup:pick'), run: () => call('backup:run'),
      lost: () => call('backup:lost'), restore: data => call('backup:restore', data),
    },
    dictate: () => invoke('dictation:start'),
    session: {
      send: (tab, content) => invoke('session:send', { tab, content }),
      bash: (tab, command) => invoke('session:bash', { tab, command }),
      bashStop: tabId => invoke('session:bashStop', tabId),
      confirmBypass: tabId => invoke('session:confirmBypass', tabId),
      respond: (tabId, requestId, response) => invoke('session:respond', { tabId, requestId, response }),
      interrupt: tabId => invoke('session:interrupt', tabId),
      restart: tabId => invoke('session:restart', tabId),
      close: tabId => invoke('session:close', tabId),
      moveProfile: data => invoke('session:moveProfile', data),
    },
    openPath: p => invoke('shell:openPath', p),
    focusWindow: () => invoke('app:focus'),
    setZoom: f => invoke('ui:zoom', f),
    attention: () => invoke('app:attention'),
    onAskClose: on('app:askClose'),
    closeSeen: () => invoke('app:closeSeen'),
    closeNow: () => invoke('app:closeNow'),
    readTaskOutput: file => invoke('task:readOutput', file),
    exportChat: data => invoke('chat:export', data),
    images: { file: (cwd, path) => invoke('files:image', { cwd, path }), web: url => invoke('web:image', url) },
    artifact: { put: (html, net = false) => invoke('artifact:put', { html, net: !!net }), save: (name, content) => invoke('artifact:save', { name, content }) },
    files: { info: (cwd, path) => invoke('files:info', { cwd, path }), open: (cwd, path, reveal = false) => invoke('files:open', { cwd, path, reveal: !!reveal }), media: (cwd, path) => invoke('files:media', { cwd, path }) },
    copyText: text => invoke('clipboard:write', text),
    pickAttachments: () => invoke('attach:pick'),
    // Pfad einer abgelegten Datei: aus dem Drop-Ereignis von Tauri (gleicher Dateiname, zuletzt abgelegt zuerst)
    pathForFile: file => {
      const name = String(file?.name || '');
      for (let i = dropped.length - 1; i >= 0; i--) if (dropped[i].split(/[\\/]/).pop() === name) return dropped[i];
      return '';
    },
    onEvent: on('claude:event'),
    deviceChats: () => invoke('remote:deviceChats'),
    onDeviceChat: on('remote:deviceChat'),
    onDeviceChatClosed: on('remote:deviceChatClosed'),
    onUsage: on('usage:update'),
    usage: { refresh: () => invoke('usage:refresh') },
    onStoreChanged: cb => on('store:changed')(() => cb()),
    onLogin: on('login:update'),
    onOllamaPull: on('ollama:pull'),
    notify: data => invoke('notify:show', data),
    extensions: {
      list: profileId => invoke('ext:list', profileId),
      action: (profileId, action, id) => invoke('ext:action', { profileId, action, id }),
    },
    remote: {
      info: () => invoke('remote:info'),
      relaySet: data => invoke('remote:relaySet', data),
      relayCode: code => invoke('remote:relayCode', code),
      hostSet: data => invoke('remote:hostSet', data),
      pairStart: () => invoke('remote:pairStart'),
      pairCancel: () => invoke('remote:pairCancel'),
      deviceSet: data => invoke('remote:deviceSet', data),
      deviceRemove: id => invoke('remote:deviceRemove', id),
      pair: data => invoke('remote:pair', data),
      hostRemove: id => invoke('remote:hostRemove', id),
      hostUpdate: data => invoke('remote:hostUpdate', data),
      ssh: {
        add: data => invoke('ssh:add', data),
        update: data => invoke('ssh:update', data),
        remove: id => invoke('ssh:remove', id),
        test: id => invoke('ssh:test', id),
        terminal: (id, login) => invoke('ssh:terminal', { id, login }),
      },
      call: (host, ch, args) => call('remote:call', host, ch, args),
      onStatus: on('remote:status'),
      onTabs: on('remote:tabs'),
      onStoreChanged: on('remote:storeChanged'),
      publishTabs: list => invoke('tabs:publish', list),
    },
    onNotifyClick: on('notify:click'),
    update: {
      state: () => call('update:state'),
      check: () => call('update:check'),
      download: () => call('update:download'),
      install: () => call('update:install'),
      onStatus: on('update:status'),
    },
    claudeUpdate: {
      state: () => call('claudeUpdate:state'),
      check: () => call('claudeUpdate:check'),
      install: () => call('claudeUpdate:install'),
      onStatus: on('claudeUpdate:status'),
    },
  };
})();
