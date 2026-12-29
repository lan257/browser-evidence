// Page-world adapter. A page can forge postMessage traffic. Revalidate at the extension boundary.
(() => {
  'use strict';
  // One allowlist shared by the page adapter, classic service worker and Node reader.
  // Unknown path components may be user names, credentials or IDs, even if alphabetic.
  const words = new Set(('api v1 v2 v3 v4 home dashboard index login logout sign-in register welcome profile account accounts settings preferences admin system user users role roles menu menus department departments group groups permissions permission projects project workspace workspaces team teams tasks task job jobs orders order products product cart items item categories category reports report analysis analytics chart charts graph data table tables file files folder folders documents document messages message notifications notification status health server assets list detail details view search query filter get post add new create edit update delete remove save submit cancel check validate upload download export import preview open close start stop run batch refresh reset sync logs log history page pages count stats summary recent errors error test demo slow fast fail').split(' '));
  const titles = new Set(('Home Dashboard Login Register Settings Profile Account Users Orders Projects Tasks Search Reports Error Details Editor 首页 登录 注册 控制台 工作台 仪表盘 设置 个人中心 用户管理 角色管理 任务管理 任务列表 任务详情 订单列表 订单详情 数据导入 数据管理 数据查询 数据分析 系统管理 文件管理 查询 列表 详情 编辑 报表 搜索 错误').split(' '));
  for (const w of 'dept depts dict type types config monitor operlog logininfor authuser changerole changestatus datascopes datascope allocatedlist unallocatedlist authorize revoke assign permission roles status clean cleaning template templates mapping validation validate inspect inspection verify tags tag labels label statistics tools tools logs operation audit structure manage management category categorylist relations canvas node nodes edge edges network graph charts upload download jobs progress result results index.js app.js main.js runtime.js vendor.js bundle.js assets static scripts js dist build'.split(' ')) words.add(w);
  for (const t of '菜单管理 部门管理 岗位管理 日志管理 操作日志 登录日志 参数设置 字典管理 数据清洗 手动清洗 自动清洗 清洗模板 数据检验 数据标签 可视分析 常用工具'.split(' ')) titles.add(t);
  function routeTemplate(path) {
    if (typeof path !== 'string' || !path.startsWith('/')) return '/:id';
    if (path === '/:external') return path;
    const parts = path.split(/[?#]/, 1)[0].split('/').filter(Boolean).slice(0, 12);
    return '/' + parts.map(part => words.has(part.toLowerCase()) ? part.toLowerCase() : ':id').join('/');
  }
  const titleTemplate = title => titles.has(title) ? title : '其他页面';
  const fieldPattern = /(password|passwd|pwd|token|secret|captcha|verif|otp|one-time-code|api[-_]?key|验证码|密码|口令|密钥|令牌|授权码)/i;
  const keyPattern = /(token|auth|password|passwd|pwd|secret|cookie|credential|jwt|sessionid|api[-_]?key|captcha|otp|验证码|密码|口令|密钥|令牌)/i;
  const credential = value => /(?:eyJ[\w-]+\.[\w-]+\.[\w-]*|\bbearer\s+\S+|(?:token|password|pwd|secret|api[-_]?key|验证码|密码|令牌)["'\s]*[:=])/i.test(value);
  function safeValue(key, raw) {
    if (keyPattern.test(key) || raw.length > 65536) return '[已屏蔽]';
    if (/^\s*[[{]/.test(raw)) {
      try {
        return JSON.stringify(JSON.parse(raw, (name, v) => keyPattern.test(name) ||
          (typeof v === 'string' && credential(v)) ? '[已屏蔽]' : v));
      } catch { return '[已屏蔽]'; }
    }
    return credential(raw) ? '[已屏蔽]' : raw;
  }
  // Never retain the underlying messages, script URLs or function names.
  const hints = [
    ['权限不足', /权限不足|无权|没有权限|禁止访问|forbidden|permission denied|access denied/i],
    ['登录失效', /未登录|重新登录|登录过期|会话过期|unauthorized|session expired/i],
    ['存在关联数据', /有关联|已关联|存在子|包含子|已被使用|正在使用|已分配|有关联数据|foreign key|in use/i],
    ['禁止删除', /不能删除|不允许删除|禁止删除|无法删除|cannot delete/i],
    ['重复数据', /已存在|重复|duplicate|already exists/i],
    ['缺少必填项', /必填|不能为空|请选择|请输入|required field|is required/i],
    ['格式错误', /格式错误|格式不正确|格式有误|invalid format/i],
    ['没有数据', /无数据|暂无数据|未找到|不存在|no data|not found/i],
    ['请求超时', /超时|timeout|timed out/i],
    ['网络异常', /网络异常|网络错误|网络连接失败|network error|failed to fetch/i],
    ['空值访问', /cannot read propert(?:y|ies) of (?:undefined|null)|null reference/i],
    ['函数不存在', /is not a function/i],
    ['变量未定义', /is not defined/i],
    ['解析失败', /解析失败|unexpected token|invalid json/i],
    ['服务异常', /服务器错误|服务异常|internal server error/i]
  ];
  const allowedHints = new Set(hints.map(([key]) => key));
  const classify = text => typeof text === 'string' ? hints.find(([,re]) => re.test(text.slice(0,512)))?.[0] : undefined;
  const position = n => Number.isSafeInteger(n) && n > 0 && n < 1e9;
  function diagnostics(e) {
    const out = {};
    if (!['error','notice','response'].includes(e?.type)) return out;
    if (e.type === 'response') {
      if (e.status !== 200 || !Number.isSafeInteger(e.code) || Math.abs(e.code) > 99999) return out;
      out.code = e.code;
      if (e.business !== '失败') return out;
    }
    if (allowedHints.has(e.hint)) out.hint = e.hint;
    if (e.type === 'error') {
      if (position(e.column)) out.column = e.column;
      const frames = [];
      if (Array.isArray(e.frames)) for (const f of e.frames.slice(0,3)) {
        if (position(f?.line) && position(f.column) && typeof f.source === 'string' && f.source.length <= 256)
          frames.push({source:routeTemplate(f.source), line:f.line, column:f.column});
      }
      if (frames.length) out.frames = frames;
    }
    return out;
  }
  if (typeof document === 'undefined') {
    globalThis.evidencePolicy = Object.freeze({routeTemplate, titleTemplate, fieldPattern, safeValue, credential, diagnostics});
    return;
  }
  const actions = new Set(['保存', '查询', '提交', '取消', '导入', '导出', '确定', '下一步']);
  const errors = new Set(['TypeError', 'ReferenceError', 'SyntaxError', 'Error', 'NetworkError', 'AbortError', 'TimeoutError']);
  const methods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
  const names = {BUTTON:'button', A:'link', INPUT:'input', TEXTAREA:'input', SELECT:'select', FORM:'form'};
  const mime = /^application\/(?:[\w.-]+\+)?json(?:;|$)/i;
  const limit = 65536;
  function requestPath(input) {
    try {
      const url = new URL(input instanceof Request ? input.url : input, document.baseURI);
      return url.origin === location.origin ? routeTemplate(url.pathname) : '/:external';
    } catch { return '/:id'; }
  }
  function exception(error, event, snapshot) {
    const output = {type:'error', kind:'Error', line:event?.lineno};
    try {
      output.kind = kind(error?.name);
      if (!snapshot) return output;
      const frames = [];
      if (event?.filename && position(event.lineno) && position(event.colno))
        frames.push({source:requestPath(event.filename), line:event.lineno, column:event.colno});
      const stack = error?.stack;
      if (typeof stack === 'string') for (const entry of stack.slice(0,8192).split('\n',12)) {
        const m = /^\s*at\s+(?:[^()]*\()?((?:https?):\/\/\S+?):(\d{1,9}):(\d{1,9})\)?\s*$/.exec(entry);
        if (!m) continue;
        const frame = {source:requestPath(m[1]),line:Number(m[2]),column:Number(m[3])};
        if (!frames.some(f => f.source === frame.source && f.line === frame.line && f.column === frame.column)) frames.push(frame);
        if (frames.length === 3) break;
      }
      const hint = classify(typeof error === 'string' ? error : error?.message ?? event?.message);
      output.line ||= frames[0]?.line;
      Object.assign(output, diagnostics({type:'error',hint,frames,column:event?.colno || frames[0]?.column}));
    } catch { /* Hostile error getters must not break the listener. */ }
    return output;
  }
  function pageContext() {
    const path = /^#!?\//.test(location.hash) ? location.hash.replace(/^#!/, '#').slice(1) : location.pathname;
    return {route:routeTemplate(path), title:titleTemplate(document.title.trim())};
  }
  function monitorPage(send, signal) {
    let previous = '';
    const page = () => {
      const context = pageContext();
      const current = JSON.stringify(context);
      if (current !== previous) { previous = current; send({type:'page', ...context}); }
    };
    page();
    // Polling avoids replacing the host application's history methods.
    const timer = setInterval(page, 500);
    const selector = '[role=alert],[role=alertdialog],.el-message,.el-message--error,.el-message--warning,.el-notification,.el-alert,.ant-message-notice,.ant-notification-notice,.toast-error,.toast-warning';
    const seen = new WeakMap();
    function inspect(el) {
      if (!el || !el.isConnected || el.closest('[hidden],[aria-hidden=true]')) return;
      const tags = String(el.className) + ' ' + el.textContent.slice(0, 256);
      const level = /error|danger|failed|failure|错误|失败|异常/i.test(tags) || el.querySelector('.ant-message-error,.ant-notification-notice-error') ? 'error' :
        /warn|警告|注意/i.test(tags) || el.querySelector('.ant-message-warning,.ant-notification-notice-warning') ? 'warning' : null;
      const hint = level ? classify(tags) : undefined;
      const key = level + ':' + (hint || '');
      if (level && seen.get(el) !== key) send({type:'notice', level, ...(hint ? {hint} : {})});
      seen.set(el, key);
    }
    const observer = new MutationObserver(records => {
      const candidates = new Set();
      for (const record of records) {
        const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
        const container = target?.closest(selector);
        if (container) candidates.add(container);
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1 || !node.isConnected) continue;
          if (node.matches(selector)) candidates.add(node);
          if (node.childElementCount) node.querySelectorAll(selector).forEach(el => candidates.add(el));
        }
      }
      candidates.forEach(inspect);
    });
    observer.observe(document, {subtree:true, childList:true, characterData:true, attributes:true, attributeFilter:['role','aria-hidden','hidden','class']});
    signal.addEventListener('abort', () => { clearInterval(timer); observer.disconnect(); }, {once:true});
  }
  const INPUT_TYPES = new Set(['text','password','textarea','select','checkbox','radio','contenteditable','email','number','search','tel','url','date','other']);
  const specialKey = /^(Enter|Escape|Tab|Backspace|Delete|Arrow(Up|Down|Left|Right)|Home|End|Page(Up|Down)|F([1-9]|1[0-2])|Shift|Control|Alt|Meta)$/;
  const MAX_LABEL = 80, MAX_VALUE = 600, MAX_KEYS = 80, STORE_BUDGET = 12000, MAX_FIELD = 200;
  const clean = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  // Optional numeric business convention: 200 success, 210 indeterminate.
  const outcome = code => code === 200 ? '成功' : code === 210 ? '未知' : Number.isSafeInteger(code) ? '失败' : '未知';
  const kind = name => errors.has(name) ? name : 'Error';
  const safeMethod = method => {
    const upper = typeof method === 'string' ? method.toUpperCase() : '';
    return methods.has(upper) ? upper : 'OTHER';
  };
  // Snapshot only on an explicit per-session opt-in. Credential-like keys never leave the page.
  function snapshotStorage() {
    const budget = {left: STORE_BUDGET};
    let truncated = false;
    const read = storage => {
      const out = {};
      let count = 0;
      try {
        const total = storage.length;
        for (let i = 0; i < total && count < MAX_KEYS; i++) {
          const key = storage.key(i);
          if (key == null || key.length > 100 || credential(key) || key === '__proto__') continue;
          let value = '';
          try { value = safeValue(key, storage.getItem(key) ?? ''); } catch { value = '[不可读]'; }
          if (value.length > MAX_VALUE) {
            truncated = true;
            value = /^\s*[[{]/.test(value) ? '[超长结构已省略]' : value.slice(0, MAX_VALUE) + '…[截断]';
          }
          if (value.length > budget.left - key.length) {
            value = value.slice(0, Math.max(0, budget.left - key.length)) + '…[截断]';
            truncated = true;
          }
          if (budget.left <= 0) { truncated = true; break; }
          out[key] = value;
          budget.left -= key.length + value.length + 6;
          count++;
        }
        if (count < total) truncated = true;
      } catch { truncated = true; }
      return out;
    };
    let local = {}, session = {};
    try { local = read(localStorage); } catch { truncated = true; }
    try { session = read(sessionStorage); } catch { truncated = true; }
    return truncated ? {local, session, truncated:true} : {local, session};
  }
  function control(target, detailed = false) {
    const controls = 'button, a, input, textarea, select, [role=button], [role=link], [role=menuitem], [role=tab], [role=treeitem], [role=option], .el-button, .el-menu-item, .el-dropdown-menu__item, .el-tabs__item, .el-tree-node__content, .el-select-dropdown__item';
    const el = target?.closest?.(detailed ? controls + ', [aria-label], [aria-labelledby], [title], [role=checkbox], [role=radio], [role=switch], .el-checkbox, .el-radio, .el-switch, .ant-btn, .ant-menu-item, label, [tabindex="0"]' : controls + ', form');
    const ariaRole = el?.getAttribute?.('role');
    const role = names[el?.tagName] || (['button', 'link', 'menuitem', 'tab', 'treeitem', 'option'].includes(ariaRole) ? ariaRole : 'control');
    if (detailed) {
      const field = el && editable(el);
      const labelled = el?.getAttribute('aria-labelledby')?.split(/\s+/).slice(0, 3).map(id => document.getElementById(id)?.textContent).join(' ').trim();
      const text = el?.getAttribute('aria-label') || labelled || el?.getAttribute('title') ||
        (field ? fieldInfo(field).label : el?.textContent || el?.querySelector('img[alt]')?.alt || '');
      const label = credential(text) ? '' : clean(text, MAX_LABEL);
      return label ? {role, label} : {role};
    }
    if (role === 'button' || role === 'link') {
      const text = (el.getAttribute('aria-label') || el.textContent || '').trim();
      if (actions.has(text)) return {role, label:text};
    }
    return {role};
  }
  function rowInfo(target) {
    const row = target?.closest?.('tr, [role=row], .el-table__row, .el-tree-node__content, .el-tree-node, .el-select-dropdown__item');
    if (!row) return null;
    const parent = row.parentElement;
    const index = parent ? Array.prototype.indexOf.call(parent.children, row) + 1 : 0;
    const raw = row.innerText || row.textContent || '';
    const text = credential(raw) ? '[已屏蔽]' : clean(raw, 160);
    return text ? {index, text} : {index};
  }
  function point(e) {
    return {x:Math.round(e.clientX), y:Math.round(e.clientY), px:Math.round(e.pageX ?? e.clientX + window.scrollX), py:Math.round(e.pageY ?? e.clientY + window.scrollY),
      vw:window.innerWidth, vh:window.innerHeight, dpr:Number((window.devicePixelRatio || 1).toFixed(2))};
  }
  function editable(target) {
    const el = target?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]');
    if (!el) return null;
    if (el.tagName === 'INPUT' && ['hidden','file','button','submit','reset','image'].includes((el.getAttribute('type') || 'text').toLowerCase())) return null;
    return el;
  }
  function fieldInfo(el) {
    let type = el.tagName === 'SELECT' ? 'select' : el.tagName === 'TEXTAREA' ? 'textarea' : el.isContentEditable ? 'contenteditable' : (el.getAttribute('type') || 'text').toLowerCase();
    if (!INPUT_TYPES.has(type)) type = 'other';
    let label = el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('title') || '';
    if (!label && el.id) {
      try { label = document.querySelector('label[for="' + CSS.escape(el.id) + '"]')?.textContent || ''; } catch { /* Ignore selector issues. */ }
    }
    if (!label) label = el.closest('label')?.textContent || '';
    if (!label) label = el.getAttribute('name') || el.id || '';
    const name = el.getAttribute('name') || '';
    const sensitive = type === 'password' || [label, name, el.id, el.autocomplete, el.placeholder, el.title].some(x => fieldPattern.test(x || ''));
    const genericLabel = /captcha|verif|otp|one-time-code|验证码/i.test([label,name,el.id,el.autocomplete].join(' ')) ? '验证码' : '密码';
    return {type, label:sensitive ? genericLabel : clean(label, MAX_LABEL), sensitive};
  }
  function fieldEvent(el, eventType) {
    const info = fieldInfo(el);
    const base = {type:eventType, role:info.type === 'select' ? 'select' : 'input', inputType:info.type, ...(info.label ? {label:info.label} : {})};
    if (info.type === 'checkbox' || info.type === 'radio') { base.checked = !!el.checked; return base; }
    if (info.sensitive) return {...base, redacted:true};
    let value = el.isContentEditable ? (el.innerText || '') : el.tagName === 'SELECT' ? Array.from(el.selectedOptions || []).map(o => o.textContent || '').join(', ') : (el.value ?? '');
    value = String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, MAX_FIELD);
    if (credential(value)) return {...base, redacted:true};
    base.value = value;
    return base;
  }
  function keyEvent(e) {
    const el = editable(e.target);
    if (el && fieldInfo(el).sensitive) return null;
    const key = e.key, mod = e.ctrlKey || e.altKey || e.metaKey;
    if (!specialKey.test(key) && !(mod && /^[A-Za-z0-9]$/.test(key))) return null;
    return {type:'key', key, ...(e.ctrlKey ? {ctrl:true} : {}), ...(e.altKey ? {alt:true} : {}), ...(e.shiftKey ? {shift:true} : {}), ...(e.metaKey ? {meta:true} : {})};
  }
  // Only inspect small, explicitly opted-in JSON. Never read the request body.
  function classifyBusiness(json, snapshot) {
    const code = json?.code, business = outcome(code);
    if (!snapshot) return {business};
    const hint = business === '失败' ? classify(json?.msg) || classify(json?.message) : undefined;
    return {business, ...diagnostics({type:'response',status:200,code,business,hint})};
  }
  async function inspect(response, signal, snapshot) {
    if (!mime.test(response.headers.get('content-type') || '') || !response.body ||
        Number(response.headers.get('content-length')) > limit) return '未知';
    const reader = response.clone().body.getReader();
    const cancel = () => { reader.cancel().catch(() => {}); };
    const alarm = setTimeout(cancel, 1500);
    signal.addEventListener('abort', cancel, {once:true});
    try {
      const decoder = new TextDecoder();
      let length = 0, text = '';
      while (!signal.aborted) {
        const {done, value} = await reader.read();
        if (done) return classifyBusiness(JSON.parse(text + decoder.decode()), snapshot);
        length += value.byteLength;
        if (length > limit) { cancel(); break; }
        text += decoder.decode(value, {stream:true});
      }
      return '未知';
    } finally {
      clearTimeout(alarm);
      signal.removeEventListener('abort', cancel);
      reader.releaseLock();
    }
  }
  window.__evidenceStop?.();
  window.__evidenceStart = (token, network, business, snapshot = false) => {
    window.__evidenceStop?.();
    const origin = location.origin;
    const session = new AbortController();
    const {signal} = session;
    const options = {capture:true, signal};
    const send = event => {
      if (!signal.aborted && location.origin === origin) {
        // Monotonic page clock only. The worker anchors it to its own clock, so a skewed page epoch cannot matter.
        window.postMessage({channel:'evidence-v1', token, event:{...(snapshot ? pageContext() : {}), ...event, perf:performance.now()}}, origin);
      }
    };
    let storeVersion = 0, lastStore = null;
    const withStore = event => {
      const store = snapshotStorage(), json = JSON.stringify(store);
      const changed = json !== lastStore;
      if (changed) { lastStore = json; storeVersion++; }
      // Always carry the full snapshot so an exported slice is self-contained; storeChanged is only a hint.
      return {...event, store, storeVer:storeVersion, storeChanged:changed};
    };
    let serial = 0;
    const begin = (method, url) => {
      const req = ++serial, start = performance.now();
      send({type:'request', req, method:safeMethod(method), ...(snapshot ? {path:requestPath(url)} : {})});
      return (status, result='未知', failure) => send({type:'response', req, status,
        ms:Math.max(0, Math.round(performance.now() - start)), ...(typeof result === 'object' ? result : {business:'未知'}),
        ...(failure ? {kind:kind(failure)} : {})});
    };
    const prevFetch = window.fetch, proto = XMLHttpRequest.prototype;
    const prevOpen = proto.open, prevSend = proto.send;
    const verbs = new WeakMap();
    function watchFetch(...args) {
      if (signal.aborted) return Reflect.apply(prevFetch, this, args);
      const finish = begin(args[1]?.method ?? args[0]?.method ?? 'GET', args[0]);
      let result;
      try { result = Reflect.apply(prevFetch, this, args); }
      catch (e) { finish(0, '未知', 'NetworkError'); throw e; }
      return result.then(response => {
        if (business === true && response.status === 200 && !signal.aborted) {
          inspect(response, signal, snapshot).then(result => finish(response.status, result), () => finish(response.status));
        } else finish(response.status);
        return response;
      }, e => {
        finish(0, '未知', e?.name === 'AbortError' ? 'AbortError' : 'NetworkError');
        throw e;
      });
    }
    function open(...args) {
      const result = Reflect.apply(prevOpen, this, args);
      verbs.set(this, [safeMethod(args[0]), args[1]]);
      return result;
    }
    function submit(...args) {
      if (signal.aborted) return Reflect.apply(prevSend, this, args);
      const finish = begin(...(verbs.get(this) || []));
      const failure = {error:'NetworkError', abort:'AbortError', timeout:'TimeoutError'};
      const events = ['load', 'abort', 'error', 'timeout'];
      const clean = () => events.forEach(name => this.removeEventListener(name, done, true));
      const done = event => {
        clean();
        let result = '未知';
        if (business === true && this.status === 200) {
          try {
            if (mime.test(this.getResponseHeader('content-type') || '') && !(Number(this.getResponseHeader('content-length')) > limit)) {
              if (this.responseType === 'json') result = classifyBusiness(this.response, snapshot);
              else if ((!this.responseType || this.responseType === 'text') && this.responseText.length <= limit)
                result = classifyBusiness(JSON.parse(this.responseText), snapshot);
            }
          } catch { /* Non-JSON body or unavailable response. */ }
        }
        finish(this.status, result, failure[event.type]);
      };
      events.forEach(name => this.addEventListener(name, done, options));
      try { return Reflect.apply(prevSend, this, args); }
      catch (e) { clean(); finish(0, '未知', 'NetworkError'); throw e; }
    }
    window.__evidenceStop = expected => {
      if (typeof expected === 'string' && expected !== token) return false;
      session.abort();
      if (window.fetch === watchFetch) window.fetch = prevFetch;
      if (proto.open === open) proto.open = prevOpen;
      if (proto.send === submit) proto.send = prevSend;
      return true;
    };
    try {
      if (snapshot) monitorPage(send, signal);
      window.addEventListener('submit', e => send({type:'submit', ...control(e.target)}), options);
      window.addEventListener('change', e => {
        if (!snapshot) { send({type:'change', ...control(e.target)}); return; }
        const el = editable(e.target);
        if (el) send({...fieldEvent(el, 'change'), snap:true});
        else send({type:'change', ...control(e.target)});
      }, options);
      window.addEventListener('input', e => {
        if (!snapshot) return;
        const el = editable(e.target);
        if (el) send({...fieldEvent(el, 'input'), snap:true});
      }, options);
      window.addEventListener('keydown', e => {
        if (!snapshot) return;
        const ev = keyEvent(e);
        if (ev) send({...ev, snap:true});
      }, options);
      window.addEventListener('click', e => {
        if (!snapshot) { send({type:'click', ...control(e.target)}); return; }
        send(withStore({type:'click', snap:true, ...control(e.target, true), ...point(e)}));
      }, options);
      window.addEventListener('contextmenu', e => {
        if (!snapshot) return;
        const row = rowInfo(e.target);
        send(withStore({type:'contextmenu', snap:true, button:e.button, ...control(e.target, true), ...point(e), ...(row ? {row} : {})}));
      }, options);
      window.addEventListener('error', e => {
        if (e instanceof ErrorEvent) send(exception(e.error, e, snapshot));
      }, options);
      window.addEventListener('unhandledrejection', e => send(exception(e.reason, undefined, snapshot)), options);
      window.addEventListener('pagehide', window.__evidenceStop, options);
      if (network) {
        if (typeof prevFetch !== 'function') throw Error('fetch unavailable');
        window.fetch = watchFetch;
        proto.open = open;
        proto.send = submit;
      }
      return {ok:true, perf:performance.now()};
    } catch {
      window.__evidenceStop();
      return {ok:false};
    }
  };
})();
