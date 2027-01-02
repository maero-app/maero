import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron'
import type { AppApi, MacEvent } from '@shared/mac-remote'

function on<T extends unknown[]>(channel: string, cb: (...args: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, ...args: unknown[]) => cb(...(args as T))
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: AppApi = {
  guard: {
    onLock: (cb) => on('guard:lock', cb),
    onSettle: (cb) => on('guard:settle', cb),
    onUnlock: (cb) => on('guard:unlock', cb),
    onRefused: (cb) => on('guard:refused', cb),
    onFree: (cb) => on('guard:free', cb),
    ack: (id, drawn) => ipcRenderer.send('guard:ack', id, drawn)
  },
  usage: {
    get: () => ipcRenderer.invoke('usage:get'),
    refresh: () => ipcRenderer.invoke('usage:refresh'),
    geminiRecheck: () => ipcRenderer.invoke('usage:gemini-recheck'),
    onUpdate: (cb) => on('usage:update', cb)
  },
  resource: {
    get: () => ipcRenderer.invoke('resource:get'),
    watch: (w) => ipcRenderer.send('resource:watch', w),
    onUpdate: (cb) => on('resource:update', cb)
  },
  macs: {
    views: () => ipcRenderer.invoke('mac:views'),
    data: (id) => ipcRenderer.invoke('mac:data', id),
    preview: (link) => ipcRenderer.invoke('mac:preview', link),
    connect: (link) => ipcRenderer.invoke('mac:connect', link),
    remove: (id) => ipcRenderer.invoke('mac:remove', id),
    retry: (id) => ipcRenderer.invoke('mac:retry', id),
    setWork: (id, on) => ipcRenderer.invoke('mac:set-work', id, on),
    work: () => ipcRenderer.invoke('mac:work'),
    workStop: (id) => ipcRenderer.invoke('mac:work-stop', id),
    page: (id, chat, before) => ipcRenderer.invoke('mac:page', id, chat, before),
    slash: (id, chat) => ipcRenderer.invoke('mac:slash', id, chat),
    send: (id, chat, text, files, queue) => ipcRenderer.invoke('mac:send', id, chat, text, files, queue),
    stop: (id, chat) => ipcRenderer.invoke('mac:stop', id, chat),
    close: (id, chat) => ipcRenderer.invoke('mac:close', id, chat),
    queue: (id, chat) => ipcRenderer.invoke('mac:queue', id, chat),
    queueRemove: (id, chat, item) => ipcRenderer.invoke('mac:queue-remove', id, chat, item),
    past: (id) => ipcRenderer.invoke('mac:past', id),
    open: (id, kind, record) => ipcRenderer.invoke('mac:open', id, kind, record),
    newOptions: (id) => ipcRenderer.invoke('mac:new-options', id),
    create: (id, req) => ipcRenderer.invoke('mac:create', id, req),
    respond: (id, perm, decision) => ipcRenderer.invoke('mac:respond', id, perm, decision),
    image: (id, url) => ipcRenderer.invoke('mac:image', id, url),
    saveFile: (id, url, name) => ipcRenderer.invoke('mac:save-file', id, url, name),
    files: (id, project, path) => ipcRenderer.invoke('mac:files', id, project, path),
    fileOpen: (id, project, path, big) => ipcRenderer.invoke('mac:file-open', id, project, path, big),
    pdfPage: (id, project, path, page) => ipcRenderer.invoke('mac:pdf-page', id, project, path, page),
    fileSave: (id, project, path, job) => ipcRenderer.invoke('mac:file-save', id, project, path, job),
    fileCancel: (job) => ipcRenderer.invoke('mac:file-cancel', job),
    terms: (id) => ipcRenderer.invoke('mac:terms', id),
    termOpen: (id, project, cols, rows) => ipcRenderer.invoke('mac:term-open', id, project, cols, rows),
    termShow: (id, term) => ipcRenderer.invoke('mac:term-show', id, term),
    termHide: (id, term) => ipcRenderer.invoke('mac:term-hide', id, term),
    termWrite: (id, term, data) => ipcRenderer.invoke('mac:term-write', id, term, data),
    termDrawn: (id, term, n) => ipcRenderer.invoke('mac:term-drawn', id, term, n),
    termSize: (id, term, cols, rows) => ipcRenderer.invoke('mac:term-size', id, term, cols, rows),
    termEnd: (id, term) => ipcRenderer.invoke('mac:term-end', id, term),
    onEvent: (cb) => on<[MacEvent]>('mac:event', cb)
  },
  remote: {
    status: () => ipcRenderer.invoke('remote:status'),
    setEnabled: (on) => ipcRenderer.invoke('remote:set-enabled', on),
    links: () => ipcRenderer.invoke('remote:links'),
    regenerate: () => ipcRenderer.invoke('remote:regenerate'),
    pushTest: () => ipcRenderer.invoke('remote:push-test'),
    appPushKey: () => ipcRenderer.invoke('remote:app-push-key'),
    setAppPushKey: (keyId, team) => ipcRenderer.invoke('remote:app-push-key-set', keyId, team),
    removeAppPushKey: () => ipcRenderer.invoke('remote:app-push-key-remove'),
    setConfig: (patch) => ipcRenderer.invoke('remote:set-config', patch),
    pairStart: () => ipcRenderer.invoke('remote:pair-start'),
    pairCancel: () => ipcRenderer.invoke('remote:pair-cancel'),
    macLinkCopy: () => ipcRenderer.invoke('remote:mac-link-copy'),
    macLinkCancel: () => ipcRenderer.invoke('remote:mac-link-cancel'),
    devices: () => ipcRenderer.invoke('remote:devices'),
    revokeDevice: (id) => ipcRenderer.invoke('remote:revoke-device', id),
    grantDevice: (id, what, on) => ipcRenderer.invoke('remote:grant-device', id, what, on),
    clearPhoneLock: () => ipcRenderer.invoke('remote:clear-phone-lock'),
    caInfo: () => ipcRenderer.invoke('remote:ca-info'),
    accessLog: () => ipcRenderer.invoke('remote:access-log'),
    onStatus: (cb) => on('remote:status', cb)
  },
  models: {
    list: () => ipcRenderer.invoke('models:list'),
    onChanged: (cb) => on('models:changed', cb)
  },
  startNotice: () => ipcRenderer.invoke('start-notice'),
  pty: {
    spawn: (req) => ipcRenderer.invoke('pty:spawn', req),
    write: (id, data) => ipcRenderer.send('pty:write', id, data),
    resize: (id, cols, rows) => ipcRenderer.send('pty:resize', id, cols, rows),
    kill: (id) => ipcRenderer.send('pty:kill', id),
    foreground: (id) => ipcRenderer.invoke('pty:foreground', id),
    list: () => ipcRenderer.invoke('pty:list'),
    screen: (id) => ipcRenderer.invoke('pty:screen', id),
    onData: (cb) => on('pty:data', cb),
    onExit: (cb) => on('pty:exit', cb),
    onOpened: (cb) => on('pty:opened', cb),
    shared: () => ipcRenderer.invoke('pty:shared'),
    onShared: (cb) => on('pty:shared', cb),
    takeSize: (id) => ipcRenderer.send('pty:take-size', id)
  },
  rules: {
    get: (projectDir) => ipcRenderer.invoke('rules:get', projectDir),
    save: (scope, projectDir, text, base) => ipcRenderer.invoke('rules:save', scope, projectDir, text, base),
    onChanged: (cb) => on('rules:changed', cb)
  },
  profiles: {
    list: () => ipcRenderer.invoke('profiles:list'),
    add: (agent, name) => ipcRenderer.invoke('profiles:add', agent, name),
    setActive: (agent, name) => ipcRenderer.invoke('profiles:setActive', agent, name),
    names: () => ipcRenderer.invoke('profiles:names'),
    onChanged: (cb) => on('profiles:changed', cb)
  },
  projects: {
    list: () => ipcRenderer.invoke('projects:list'),
    pick: () => ipcRenderer.invoke('projects:pick'),
    create: (name) => ipcRenderer.invoke('projects:create', name),
    update: (id, patch) => ipcRenderer.invoke('projects:update', id, patch),
    remove: (id) => ipcRenderer.invoke('projects:remove', id),
    trustPick: (id) => ipcRenderer.invoke('projects:trust-pick', id),
    untrust: (id, path) => ipcRenderer.invoke('projects:untrust', id, path),
    onChanged: (cb) => on('projects:changed', cb)
  },
  acp: { status: () => ipcRenderer.invoke('acp:status') },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    set: (patch) => ipcRenderer.invoke('settings:set', patch),
    onOpen: (cb) => on('settings:open', cb)
  },
  firstRun: {
    get: () => ipcRenderer.invoke('first-run:get'),
    setStep: (step) => ipcRenderer.invoke('first-run:step', step),
    done: () => ipcRenderer.invoke('first-run:done'),
    check: (tool) => ipcRenderer.invoke('first-run:check', tool),
    optional: () => ipcRenderer.invoke('first-run:optional'),
    login: (tool) => ipcRenderer.invoke('first-run:login', tool),
    cancelLogin: (tool) => ipcRenderer.invoke('first-run:login-cancel', tool),
    onGuide: (cb) => on('first-run:guide', cb)
  },
  restart: {
    plan: () => ipcRenderer.invoke('app:restart-plan'),
    run: () => ipcRenderer.invoke('app:restart')
  },
  update: {
    get: () => ipcRenderer.invoke('update:get'),
    check: () => ipcRenderer.invoke('update:check'),
    download: () => ipcRenderer.invoke('update:download'),
    restart: (confirmed) => ipcRenderer.invoke('update:restart', confirmed),
    onState: (cb) => on('update:state', cb)
  },
  shortcuts: {
    status: () => ipcRenderer.invoke('shortcuts:status'),
    onStatus: (cb) => on('shortcuts:status', cb),
    onRun: (cb) => on('shortcuts:run', cb),
    recording: (v) => ipcRenderer.send('shortcuts:recording', v)
  },
  chat: {
    open: (req) => ipcRenderer.invoke('chat:open', req),
    send: (id, text, atts, mode, ai) => ipcRenderer.invoke('chat:send', id, text, atts, mode, ai),
    enqueue: (id, text, atts, mode, ai) => ipcRenderer.invoke('chat:enqueue', id, text, atts, mode, ai),
    queue: (id) => ipcRenderer.invoke('chat:queue', id),
    imageData: (path) => ipcRenderer.invoke('chat:image-data', path),
    saveFile: (path) => ipcRenderer.invoke('chat:save-file', path),
    copyImage: (path) => ipcRenderer.invoke('chat:copy-image', path),
    queueRemove: (id, itemId) => ipcRenderer.send('chat:queue-remove', id, itemId),
    queueMove: (id, itemId, d) => ipcRenderer.send('chat:queue-move', id, itemId, d),
    queueSendNow: (id, itemId) => ipcRenderer.invoke('chat:queue-send-now', id, itemId),
    onQueue: (cb) => on('chat:queue', cb),
    stop: (id) => ipcRenderer.send('chat:stop', id),
    close: (id) => ipcRenderer.send('chat:close', id),
    list: () => ipcRenderer.invoke('chat:list'),
    history: (id) => ipcRenderer.invoke('chat:history', id),
    page: (id, before) => ipcRenderer.invoke('chat:page', id, before),
    onEvent: (cb) => on('chat:event', cb),
    onInfo: (cb) => on('chat:info', cb),
    onActivity: (cb) => on('chat:activity', cb),
    onPulse: (cb) => on('chat:pulse', cb),
    onWorkerClosed: (cb) => on('chat:closed', cb),
    closeWorker: (id) => ipcRenderer.invoke('chat:close-worker', id),
    closeFinished: (rootId) => ipcRenderer.invoke('chat:close-finished', rootId),
    closedWorkers: (rootId) => ipcRenderer.invoke('chat:closed-workers', rootId),
    reopenWorker: (rootId, id) => ipcRenderer.invoke('chat:reopen-worker', rootId, id),
    subagents: (rootId) => ipcRenderer.invoke('chat:subagents', rootId),
    commands: (rootId) => ipcRenderer.invoke('chat:commands', rootId),
    onSubagents: (cb) => on('chat:subagents-changed', cb),
    workerNotify: (rootId) => ipcRenderer.invoke('chat:worker-notify', rootId),
    onWorkerNotify: (cb) => on('chat:worker-notify', cb),
    presence: (id, p) => ipcRenderer.send('chat:presence', id, p),
    onReveal: (cb) => on('chat:reveal', cb),
    setModel: (id, model, effort) => ipcRenderer.invoke('chat:set-model', id, model, effort),
    moveNow: (id, shown) => ipcRenderer.invoke('chat:move-now', id, shown),
    switchAgent: (id, agent, model, effort) => ipcRenderer.invoke('chat:switch-agent', id, agent, model, effort),
    slash: (id) => ipcRenderer.invoke('chat:slash', id),
    aiChoices: () => ipcRenderer.invoke('chat:ai-choices'),
    setSessionRules: (id, rules) => ipcRenderer.invoke('chat:set-session-rules', id, rules),
    rename: (id, title) => ipcRenderer.invoke('chat:rename', id, title),
    move: (id, place) => ipcRenderer.invoke('chat:move', id, place)
  },
  chatLogs: {
    list: () => ipcRenderer.invoke('chats:list'),
    rename: (id, title) => ipcRenderer.invoke('chats:rename', id, title),
    move: (id, place) => ipcRenderer.invoke('chats:move', id, place),
    favorite: (id, on) => ipcRenderer.invoke('chats:favorite', id, on),
    open: (id) => ipcRenderer.invoke('chats:open', id),
    remove: (id) => ipcRenderer.invoke('chats:remove', id),
    undelete: (id) => ipcRenderer.invoke('chats:undelete', id),
    onChanged: (cb) => {
      const h = () => cb()
      ipcRenderer.on('chats:changed', h)
      return () => ipcRenderer.removeListener('chats:changed', h)
    }
  },
  snippets: {
    list: (kind) => ipcRenderer.invoke('snippets:list', kind),
    save: (input) => ipcRenderer.invoke('snippets:save', input),
    remove: (id) => ipcRenderer.invoke('snippets:remove', id),
    touch: (id) => ipcRenderer.invoke('snippets:touch', id),
    onChanged: (cb) => on('snippets:changed', cb)
  },
  history: {
    list: () => ipcRenderer.invoke('history:list'),
    restore: (id) => ipcRenderer.invoke('history:restore', id),
    remove: (id) => ipcRenderer.invoke('history:remove', id),
    undelete: (id) => ipcRenderer.invoke('history:undelete', id),
    patch: (id, p) => ipcRenderer.invoke('history:patch', id, p),
    move: (id, place) => ipcRenderer.invoke('history:move', id, place),
    onChanged: (cb) => on('history:changed', cb)
  },
  permissions: {
    respond: (id, d) => ipcRenderer.send('perm:respond', id, d),
    modes: () => ipcRenderer.invoke('perm:modes'),
    setMode: (mode, chatId) => ipcRenderer.invoke('perm:set-mode', mode, chatId),
    setAsk: (what, on) => ipcRenderer.invoke('perm:set-ask', what, on),
    onModes: (cb) => on('perm:modes', cb),
    secretUses: (limit) => ipcRenderer.invoke('perm:secret-uses', limit),
    secretSites: () => ipcRenderer.invoke('perm:secret-sites'),
    addSecretSite: (name, site) => ipcRenderer.invoke('perm:secret-site-add', name, site),
    removeSecretSite: (name, site) => ipcRenderer.invoke('perm:secret-site-remove', name, site),
    trustSecretSites: () => ipcRenderer.invoke('perm:secret-sites-trust'),
    pending: () => ipcRenderer.invoke('perm:pending'),
    onRequest: (cb) => on('perm:request', cb),
    onResolved: (cb) => on('perm:resolved', cb),
    onReveal: (cb) => on('perm:reveal', cb)
  },
  show: {
    pending: () => ipcRenderer.invoke('show:pending'),
    open: (id) => ipcRenderer.invoke('show:open', id),
    reveal: (id, token) => ipcRenderer.invoke('show:reveal', id, token),
    copy: (id, token, what) => ipcRenderer.invoke('show:copy', id, token, what),
    close: (id, token) => ipcRenderer.invoke('show:close', id, token),
    onRequest: (cb) => on('show:request', cb),
    onSeen: (cb) => on('show:seen', cb),
    onResolved: (cb) => on('show:resolved', cb)
  },
  pin: {
    pending: () => ipcRenderer.invoke('pin:pending'),
    open: (id) => ipcRenderer.invoke('pin:open', id),
    press: (id, token, seq, x, y) => ipcRenderer.invoke('pin:press', id, token, seq, x, y),
    digits: (id, token, value) => ipcRenderer.invoke('pin:digits', id, token, value),
    done: (id, token) => ipcRenderer.invoke('pin:done', id, token),
    cancel: (id, token) => ipcRenderer.invoke('pin:cancel', id, token),
    onRequest: (cb) => on('pin:request', cb),
    onClaimed: (cb) => on('pin:claimed', cb),
    onResolved: (cb) => on('pin:resolved', cb)
  },
  dialog: {
    pickFolder: (start) => ipcRenderer.invoke('dialog:pickFolder', start),
    pickFiles: () => ipcRenderer.invoke('dialog:pickFiles')
  },
  voice: {
    start: () => ipcRenderer.invoke('voice:start'),
    stop: (opts) => ipcRenderer.send('voice:stop', opts?.discard === true),
    onEvent: (cb) => on('voice:event', cb),
    openWords: () => ipcRenderer.send('voice:open-words'),
    engines: () => ipcRenderer.invoke('voice:engines'),
    installModel: (engine) => ipcRenderer.send('voice:install-model', engine),
    cancelModel: (engine) => ipcRenderer.send('voice:cancel-model', engine),
    removeModel: (engine) => ipcRenderer.send('voice:remove-model', engine),
    onEngines: (cb) => on('voice:engines', cb)
  },
  conversation: {
    start: (targetChatId) => ipcRenderer.invoke('conv:start', targetChatId),
    stop: () => ipcRenderer.send('conv:stop'),
    state: () => ipcRenderer.invoke('conv:state'),
    setView: (chatId) => ipcRenderer.send('conv:view', chatId),
    answerSwitch: (chatId, move) => ipcRenderer.invoke('conv:switch', chatId, move),
    setPin: (chatId) => ipcRenderer.invoke('conv:pin', chatId),
    setHandsFree: (on) => ipcRenderer.invoke('conv:hands-free', on),
    onEvent: (cb) => on('conv:event', cb),
    onHotkey: (cb) => on('conv:hotkey', cb),
    hotkeyStatus: () => ipcRenderer.invoke('conv:hotkey-status'),
    onHotkeyStatus: (cb) => on('conv:hotkey-status', cb)
  },
  voiceChat: {
    info: () => ipcRenderer.invoke('voice-chat:info'),
    license: () => ipcRenderer.invoke('voice-chat:license'),
    install: (fresh) => ipcRenderer.send('voice-chat:install', fresh === true),
    cancel: () => ipcRenderer.send('voice-chat:cancel'),
    remove: () => ipcRenderer.invoke('voice-chat:remove'),
    onModel: (cb) => on('voice-chat:model', cb)
  },
  openPrivacySettings: (pane) => ipcRenderer.send('privacy:open', pane),
  browser: {
    setBounds: (b) => ipcRenderer.send('browser:bounds', b),
    navigate: (url) => ipcRenderer.send('browser:navigate', url),
    back: () => ipcRenderer.send('browser:back'),
    forward: () => ipcRenderer.send('browser:forward'),
    reload: () => ipcRenderer.send('browser:reload'),
    openOutside: () => ipcRenderer.send('browser:open-outside'),
    onState: (cb) => on('browser:state', cb),
    onAgent: (cb) => on('browser:agent', cb),
    onTabs: (cb) => on('browser:tabs', cb),
    selectTab: (id) => ipcRenderer.send('browser:select-tab', id),
    closeTab: (id) => ipcRenderer.send('browser:close-tab', id),
    newTab: () => ipcRenderer.send('browser:new-tab'),
    stop: () => ipcRenderer.send('browser:stop'),
    zoom: (step) => ipcRenderer.send('browser:zoom', step),
    find: (text, forward) => ipcRenderer.send('browser:find', text, forward),
    stopFind: () => ipcRenderer.send('browser:stop-find'),
    onFound: (cb) => on('browser:found', cb),
    onCommand: (cb) => on('browser:command', cb),
    hold: (id, held) => ipcRenderer.send('browser:hold', id, held),
    freeze: () => ipcRenderer.invoke('browser:freeze'),
    openDownloads: () => ipcRenderer.send('browser:open-downloads'),
    library: (q) => ipcRenderer.invoke('browser:library', q),
    suggest: (q) => ipcRenderer.invoke('browser:suggest', q),
    toggleBookmark: () => ipcRenderer.send('browser:bookmark'),
    removeBookmark: (id) => ipcRenderer.send('browser:remove-bookmark', id),
    removeVisit: (id) => ipcRenderer.send('browser:remove-visit', id),
    clearVisits: () => ipcRenderer.send('browser:clear-visits'),
    configureHistory: (p) => ipcRenderer.send('browser:configure-history', p),
    onLibrary: (cb) => on('browser:library-changed', cb)
  }
}

contextBridge.exposeInMainWorld('api', api)
