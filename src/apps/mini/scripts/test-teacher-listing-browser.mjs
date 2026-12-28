// S02-05 H5 真实浏览器点击验收：启动内存 Nest API + Vite H5，使用系统 Chrome/Edge
// 通过 Chrome DevTools Protocol 发送真实鼠标事件，验证未上架原因 -> 重新检查 -> 上架进大厅 -> 筛选项 -> 下架 -> 家长/匿名保护。
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateTotp } from '../../../packages/auth/dist/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..', '..', '..');
const miniDir = path.join(root, 'apps', 'mini');
const evidenceDir = path.join(root, 'evidence');
const screenshotsDir = path.join(evidenceDir, 'screenshots');
const logPath = path.join(evidenceDir, 'tests', '20261228_s02-05-browser-test.log');
fs.mkdirSync(screenshotsDir, { recursive: true });

const API_PORT = 3000;
const WEB_PORT = 5173;
const API_URL = `http://127.0.0.1:${API_PORT}`;
const APP_URL = `http://127.0.0.1:${WEB_PORT}/`;

const parentPhone = '13800000101';
const teacherPhone = '13900000101';
const adminLoginName = 'admin@example.test';
const adminPassword = 'CorrectHorseBattery12!';
const adminTotpSecret = 'JBSWY3DPEHPK3PXP';

const completeProfile = {
  subjects: ['subject_math', 'subject_english'],
  gradeRange: ['初中', '高中'],
  serviceModes: ['上门', '网络'],
  availability: ['周六上午', '周日下午'],
  regionCode: 'region_tianjin_nankai',
  education: '测试大学 数学 硕士',
  experience: '3 年数学辅导经验'
};

const logs = [];
const shots = [];
const networkRequests = [];
const networkResponses = [];
let suppressNetworkTracking = false;
const cleanup = { children: [], browser: null, cdp: null, profileDir: '' };

function log(line) {
  const stamp = new Date().toISOString();
  const entry = `[${stamp}] ${line}`;
  logs.push(entry);
  console.log(entry);
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

function isPortOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}

async function waitForHttp(url, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await sleep(150);
  }
  throw new Error(`等待 ${label} 就绪超时：${url}`);
}

async function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } else {
    child.kill('SIGTERM');
  }
  await sleep(250);
}

async function apiRequest(method, urlPath, body, token) {
  const response = await fetch(`${API_URL}${urlPath}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {})
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: response.status, json, text };
}

function expectData(result, expectedStatus, label) {
  assert.equal(result.status, expectedStatus, `${label}: 期望 HTTP ${expectedStatus}，实际 ${result.status} ${result.text}`);
  return result.json?.data;
}

async function register(phone, role) {
  expectData(await apiRequest('POST', '/auth/request-code', { phone }), 201, `${role}请求验证码`);
  const data = expectData(await apiRequest('POST', '/auth/register', {
    phone,
    code: '123456',
    role,
    consent: { userAgreement: true, privacyPolicy: true, disclaimer: true }
  }), 201, `${role}注册登录`);
  return { token: data.accessToken, userId: data.user.id };
}

async function createPublishedRequirement(parentToken) {
  const child = expectData(await apiRequest('POST', '/children', { displayName: '浏览器测试孩子', ageScope: '未成年人' }, parentToken), 201, '创建孩子');
  const consent = expectData(await apiRequest('POST', `/children/${child.id}/consents`, {
    textVersion: 'guardian-consent-v1',
    consentScope: { purpose: '需求发布', dataScope: ['需求匹配'] }
  }, parentToken), 201, '监护授权');
  const draft = expectData(await apiRequest('POST', '/requirements/drafts', {
    childProfileId: child.id,
    guardianConsentId: consent.id,
    learnerAgeScope: '未成年人'
  }, parentToken), 201, '创建需求草稿');
  expectData(await apiRequest('PATCH', `/requirements/drafts/${draft.id}`, {
    subjectCode: 'subject_math',
    grade: '高中',
    regionCode: 'region_tianjin_nankai',
    serviceMode: '上门',
    listType: '频课',
    hourlyRate: 12000,
    sessionHours: 2,
    weeklyFreq: 2,
    totalSessions: 8,
    detail: '家长手机 13800000101，孩子称呼 小秘密，详细地址 测试门牌号 999'
  }, parentToken), 200, '补充需求字段');
  expectData(await apiRequest('POST', `/requirements/drafts/${draft.id}/publish`, {}, parentToken), 201, '发布需求');
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = [];
    ws.addEventListener('message', (event) => {
      const raw = typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8');
      const message = JSON.parse(raw);
      if (message.id) {
        const waiter = this.pending.get(message.id);
        if (!waiter) return;
        this.pending.delete(message.id);
        if (message.error) waiter.reject(new Error(`${waiter.method} 失败：${JSON.stringify(message.error)}`));
        else waiter.resolve(message.result);
      } else if (message.method) {
        for (const listener of this.listeners) listener(message.method, message.params);
      }
    });
  }

  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error(`无法连接 CDP WebSocket：${url}`)), { once: true });
    });
    return new CDP(ws);
  }

  onEvent(listener) { this.listeners.push(listener); }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() { try { this.ws.close(); } catch {} }
}

const cdp = () => cleanup.cdp;

async function evaluate(expression) {
  const result = await cdp().send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) {
    throw new Error(`页面脚本执行失败：${result.exceptionDetails.exception?.description || result.exceptionDetails.text}`);
  }
  return result.result.value;
}

async function waitForPage(expression, message, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let lastText = '';
  while (Date.now() < deadline) {
    try {
      const ok = await evaluate(`Boolean(${expression})`);
      if (ok) return;
      lastText = await evaluate('document.body?.innerText || ""');
    } catch {}
    await sleep(120);
  }
  throw new Error(`等待页面状态超时：${message}；当前页面文本：${lastText.slice(0, 800)}`);
}

function buttonByText(text) {
  return `[...document.querySelectorAll('button')].find((el) => el.textContent.trim() === ${JSON.stringify(text)})`;
}

async function clickExpression(expression, label) {
  const rect = await evaluate(`(() => {
    const el = ${expression};
    if (!el) return null;
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width, height: r.height };
  })()`);
  assert.ok(rect && rect.width > 0 && rect.height > 0, `找不到可点击元素：${label}`);
  await sleep(100);
  const point = await evaluate(`(() => {
    const el = ${expression};
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  const x = Math.round(point.x);
  const y = Math.round(point.y);
  await cdp().send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await cdp().send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await cdp().send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  await sleep(150);
}

async function clickButton(text) {
  log(`点击按钮：${text}`);
  await clickExpression(buttonByText(text), `按钮「${text}」`);
}

async function typeInto(selector, text) {
  await clickExpression(`document.querySelector(${JSON.stringify(selector)})`, `输入框 ${selector}`);
  await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el && el.select) el.select(); return true; })()`);
  await cdp().send('Input.insertText', { text });
  await sleep(80);
}

async function selectByLabel(labelText, value) {
  const ok = await evaluate(`(() => {
    const label = [...document.querySelectorAll('.mini-hall-filters label')].find((el) => el.textContent.includes(${JSON.stringify(labelText)}));
    const select = label?.querySelector('select');
    if (!select) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(select, ${JSON.stringify(value)});
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return select.value === ${JSON.stringify(value)};
  })()`);
  assert.ok(ok, `无法设置筛选下拉框：${labelText}=${value}`);
  await sleep(100);
}

async function bodyText() { return evaluate('document.body.innerText'); }
async function cardCount() { return evaluate('document.querySelectorAll(".mini-hall-card").length'); }

function requestCount(pathname) {
  return networkRequests.filter((item) => item.pathname === pathname).length;
}

async function screenshot(name) {
  const full = await cdp().send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, fromSurface: true });
  const file = path.join(screenshotsDir, name);
  fs.writeFileSync(file, Buffer.from(full.data, 'base64'));
  shots.push(path.relative(root, file).replaceAll('\\', '/'));
  log(`保存截图：${shots[shots.length - 1]}`);
}

async function loginInBrowser(role, phone) {
  log(`浏览器登录角色：${role}`);
  await clickButton(role);
  if (role === '教员') {
    await waitForPage('document.body.innerText.includes("发现值得辅导的需求")', '切换到教员登录标题');
  } else {
    await waitForPage('document.body.innerText.includes("从一个真实需求开始")', '切换到家长登录标题');
  }
  await typeInto('input[placeholder="请输入 11 位手机号"]', phone);
  await clickButton('获取验证码');
  await typeInto('input[placeholder="6 位验证码"]', '123456');
  await clickExpression('document.querySelector(".mini-consent input[type=checkbox]")', '同意协议复选框');
  assert.equal(await evaluate('document.querySelector(".mini-consent input[type=checkbox]").checked'), true, '同意协议复选框应被勾选');
  await clickButton('登录 / 注册');
}

async function fetchFromPage(urlPath, token) {
  suppressNetworkTracking = true;
  try {
    const result = await evaluate(`(async () => {
      const token = ${token ? 'localStorage.getItem("shiyu:user:accessToken")' : 'null'};
      const response = await fetch(${JSON.stringify(urlPath)}, { headers: token ? { authorization: 'Bearer ' + token } : {} });
      let body = null;
      try { body = await response.json(); } catch {}
      return { status: response.status, code: body?.code ?? null, message: body?.message ?? null };
    })()`);
    await sleep(100);
    return result;
  } finally {
    suppressNetworkTracking = false;
  }
}

try {
  assert.equal(await isPortOpen(API_PORT), false, `端口 ${API_PORT} 已被占用，请先释放后再运行浏览器验收`);
  assert.equal(await isPortOpen(WEB_PORT), false, `端口 ${WEB_PORT} 已被占用，请先释放后再运行浏览器验收`);

  const apiEnv = { ...process.env };
  delete apiEnv.DB_PASSWORD;
  delete apiEnv.MSSQL_SA_PASSWORD;
  delete apiEnv.ADMIN_DEPUTY_LOGIN;
  delete apiEnv.ADMIN_DEPUTY_PASSWORD;
  Object.assign(apiEnv, {
    API_PORT: String(API_PORT),
    API_HOST: '127.0.0.1',
    USER_STORE: 'memory',
    AUTH_STATE_STORE: 'memory',
    AUTH_PHONE_ENCRYPTION_KEY_HEX: '01'.repeat(32),
    AUTH_PHONE_INDEX_KEY_HEX: '02'.repeat(32),
    AUTH_JWT_SECRET: 's02-05-browser-test-secret-012345678901234567890123',
    ADMIN_LOGIN: adminLoginName,
    ADMIN_PASSWORD: adminPassword,
    ADMIN_TOTP_SECRET: adminTotpSecret,
    ADMIN_USER_ID: '00000000-0000-4000-8000-000000000010'
  });

  const apiLogs = [];
  const viteLogs = [];
  log('启动内存模式 Nest API 与 Vite H5 开发服务器');
  const apiProcess = spawn(process.execPath, [path.join(root, 'apps', 'api', 'dist', 'nest', 'main.js')], {
    cwd: root,
    env: apiEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });
  cleanup.children.push(apiProcess);
  apiProcess.stdout.on('data', (chunk) => apiLogs.push(String(chunk)));
  apiProcess.stderr.on('data', (chunk) => apiLogs.push(String(chunk)));
  apiProcess.once('exit', (code) => { if (code !== 0) apiLogs.push(`API 进程退出码 ${code}`); });

  const viteProcess = spawn(process.execPath, [
    path.join(miniDir, 'node_modules', 'vite', 'bin', 'vite.js'),
    '--host', '127.0.0.1', '--port', String(WEB_PORT), '--strictPort'
  ], {
    cwd: miniDir,
    env: { ...process.env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });
  cleanup.children.push(viteProcess);
  viteProcess.stdout.on('data', (chunk) => viteLogs.push(String(chunk)));
  viteProcess.stderr.on('data', (chunk) => viteLogs.push(String(chunk)));
  viteProcess.once('exit', (code) => { if (code !== 0) viteLogs.push(`Vite 进程退出码 ${code}`); });

  await waitForHttp(`${API_URL}/healthz`, 20000, 'Nest API');
  await waitForHttp(APP_URL, 20000, 'Vite H5');
  log('服务就绪');

  // 通过 API 准备合成测试数据（均为测试号码与虚构信息）。
  const parent = await register(parentPhone, '家长');
  const teacher = await register(teacherPhone, '教员');
  log(`已注册合成测试账号：家长 ${parent.userId}、教员 ${teacher.userId}`);
  const adminData = expectData(await apiRequest('POST', '/admin/login', {
    login: adminLoginName,
    password: adminPassword,
    totpCode: generateTotp(adminTotpSecret)
  }), 201, '管理员登录');
  const adminToken = adminData.accessToken;
  await createPublishedRequirement(parent.token);
  log('已通过 API 创建并发布一条包含虚构敏感详情的高中数学需求');
  const certification = expectData(await apiRequest('POST', '/teacher/certification', {
    realName: '浏览器测试教员',
    school: '测试大学',
    major: '数学',
    degree: '硕士',
    idCardHash: 'ab'.repeat(32),
    idCardKey: 'private/test/id-card-browser'
  }, teacher.token), 201, '提交教员认证');
  log(`已提交教员认证：${certification.id}（待审）`);

  // 选择系统浏览器（Chrome 优先，其次 Edge）。
  const browserCandidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ].filter(Boolean);
  const browserPath = browserCandidates.find((candidate) => fs.existsSync(candidate));
  assert.ok(browserPath, `未找到 Chrome/Edge，已检查：${browserCandidates.join(' | ')}`);
  const debuggingPort = await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); });
  });
  cleanup.profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiyu-s02-05-browser-'));
  log(`启动真实浏览器：${path.basename(browserPath)}（CDP 端口 ${debuggingPort}）`);
  const browserProcess = spawn(browserPath, [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--mute-audio',
    `--remote-debugging-port=${debuggingPort}`,
    `--user-data-dir=${cleanup.profileDir}`,
    '--window-size=430,1400',
    '--hide-scrollbars',
    'about:blank'
  ], { stdio: ['ignore', 'ignore', 'ignore'], windowsHide: true });
  cleanup.browser = browserProcess;

  const version = await (async () => {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      try {
        const response = await fetch(`http://127.0.0.1:${debuggingPort}/json/version`);
        if (response.ok) return await response.json();
      } catch {}
      await sleep(150);
    }
    throw new Error('浏览器 CDP 未在 20 秒内就绪');
  })();
  log(`浏览器版本：${version.Browser}`);
  const targets = await (await fetch(`http://127.0.0.1:${debuggingPort}/json/list`)).json();
  const target = targets.find((item) => item.type === 'page');
  assert.ok(target?.webSocketDebuggerUrl, '未找到浏览器页面 target');
  cleanup.cdp = await CDP.connect(target.webSocketDebuggerUrl);
  cleanup.cdp.onEvent((method, params) => {
    if (suppressNetworkTracking) return;
    if (method === 'Network.requestWillBeSent') {
      try {
        const parsed = new URL(params.request.url);
        networkRequests.push({ pathname: parsed.pathname, method: params.request.method, url: params.request.url });
      } catch {}
    } else if (method === 'Network.responseReceived') {
      try {
        const parsed = new URL(params.response.url);
        networkResponses.push({ pathname: parsed.pathname, status: params.response.status });
      } catch {}
    }
  });
  await cdp().send('Page.enable');
  await cdp().send('Runtime.enable');
  await cdp().send('Network.enable');
  await cdp().send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp().send('Emulation.setDeviceMetricsOverride', { width: 430, height: 1400, deviceScaleFactor: 1, mobile: false });

  // 1. 打开 H5，未登录只显示登录页，不触发上架状态或需求大厅请求。
  log('步骤 1：打开 H5 登录页');
  await cdp().send('Page.navigate', { url: APP_URL });
  await waitForPage('document.querySelector(".mini-auth-card") && document.body.innerText.includes("手机号登录")', 'H5 登录页渲染');
  assert.equal(await evaluate('document.querySelector(".mini-hall-card") === null && !document.body.innerText.includes("可浏览需求")'), true, '未登录时不应显示需求大厅内容');
  const anonymousListing = await fetchFromPage('/api/teacher/listing-status', false);
  assert.equal(anonymousListing.status, 401, '匿名查询上架状态应返回 401');
  const anonymousHall = await fetchFromPage('/api/teacher/requirements/hall', false);
  assert.equal(anonymousHall.status, 401, '匿名访问需求大厅应返回 401');
  log(`匿名保护通过：listing-status=${anonymousListing.status}，hall=${anonymousHall.status}`);
  assert.equal(requestCount('/api/teacher/requirements/hall'), 0, '未登录不应请求需求大厅');
  await screenshot('20261228_s02-05_01-login.png');

  // 2. 教员登录，进入未上架状态页，展示明确原因与 7 个缺失字段。
  log('步骤 2：教员角色登录并查看未上架原因');
  await loginInBrowser('教员', teacherPhone);
  await waitForPage('document.querySelector(".mini-listing-status--blocked")', '教员未上架提示出现');
  let text = await bodyText();
  assert.ok(text.includes('暂未上架，不能浏览需求大厅'), '应展示未上架标题');
  assert.ok(text.includes('教员认证尚未通过，暂未上架'), '应展示认证未通过原因');
  assert.ok(text.includes('教员资料未完善（缺少：科目、年级范围、服务方式、可授课时段、常驻区域、教育背景、教学经验），暂未上架'), '应展示简历缺失原因及字段列表');
  assert.ok(text.includes('待审'), '应展示认证状态待审');
  assert.ok(text.includes('账号状态') && text.includes('正常'), '应展示账号状态正常');
  assert.ok(text.includes('重新检查上架状态'), '应展示重新检查按钮');
  assert.equal(await cardCount(), 0, '未上架时不应出现需求卡片');
  assert.equal(requestCount('/api/teacher/requirements/hall'), 0, '未上架时前端不应请求需求大厅');
  assert.ok(requestCount('/api/teacher/listing-status') >= 1, '应请求上架状态接口');
  log('未上架原因与 7 个缺失字段展示正确，且未触发需求大厅请求');
  await screenshot('20261228_s02-05_02-unlisted-reasons.png');

  // 3. 点击“重新检查上架状态”仍保持未上架并重新请求状态接口。
  log('步骤 3：点击「重新检查上架状态」（条件仍未满足）');
  const statusCountBefore = requestCount('/api/teacher/listing-status');
  await clickButton('重新检查上架状态');
  await waitForPage('document.querySelector(".mini-listing-status--blocked")', '重新检查后仍为未上架');
  const statusCountAfter = requestCount('/api/teacher/listing-status');
  assert.ok(statusCountAfter > statusCountBefore, '重新检查应重新请求上架状态接口');
  assert.ok((await bodyText()).includes('教员认证尚未通过，暂未上架'), '未满足条件时仍展示原因');
  assert.equal(await cardCount(), 0, '未上架时仍不应出现需求卡片');

  // 4. 后端补齐认证（管理员审核通过）与简历必填项；浏览器点击重新检查 -> 上架并进入大厅。
  log('步骤 4：后端通过认证并补齐简历，浏览器点击重新检查');
  expectData(await apiRequest('POST', `/admin/teacher-certifications/${certification.id}/review`, { decision: '通过' }, adminToken), 201, '管理员审核认证通过');
  expectData(await apiRequest('PATCH', '/teacher/profile', completeProfile, teacher.token), 200, '补齐教员简历');
  await clickButton('重新检查上架状态');
  await waitForPage('document.querySelector(".mini-hall-card") && document.querySelector(".mini-listing-status--ok")', '上架后需求大厅卡片出现');
  text = await bodyText();
  assert.ok(text.includes('已上架'), '应展示已上架状态');
  assert.ok(text.includes('账号状态正常、教员认证已通过、简历必填项完整'), '应展示上架依据');
  assert.ok(text.includes('数学 · 高中'), '卡片应展示科目与年级');
  assert.ok(text.includes('南开区 · 上门 · 频课'), '卡片应展示区域、方式与需求类型');
  assert.ok(text.includes('¥120/小时'), '卡片应展示时薪');
  assert.ok(text.includes('2 小时') && text.includes('每周 2 次') && text.includes('8 次'), '卡片应展示课时与频次');
  assert.ok(text.includes('已发布'), '卡片应展示已发布状态');
  for (const secret of [parentPhone, '小秘密', '测试门牌号', '浏览器测试孩子', '家长手机']) {
    assert.equal(text.includes(secret), false, `需求大厅页面不应出现敏感内容：${secret}`);
  }
  assert.equal(await cardCount(), 1, '上架后应展示 1 条需求');
  assert.ok(requestCount('/api/teacher/requirements/hall') >= 1, '上架后应请求需求大厅接口');
  log('上架后成功进入需求大厅：卡片字段完整且无家长手机号/称呼/门牌号等敏感信息');
  await screenshot('20261228_s02-05_03-listed-hall.png');

  // 5. 浏览器筛选：选英语无结果，重置后恢复；再选数学点筛选有结果。
  log('步骤 5：浏览器筛选科目并重置');
  await selectByLabel('科目', 'subject_english');
  await clickButton('筛选');
  await waitForPage('document.querySelector(".mini-empty") && document.querySelector(".mini-empty").textContent.includes("当前筛选条件下没有可浏览的需求")', '筛选英语后空结果提示');
  assert.equal(await cardCount(), 0, '筛选英语应无结果');
  await screenshot('20261228_s02-05_04-filter-empty.png');
  await clickButton('重置');
  await waitForPage('document.querySelectorAll(".mini-hall-card").length === 1', '重置后恢复需求卡片');
  await selectByLabel('科目', 'subject_math');
  await clickButton('筛选');
  await waitForPage('document.querySelectorAll(".mini-hall-card").length === 1', '筛选数学有结果');
  assert.ok((await bodyText()).includes('数学 · 高中'), '筛选数学应返回数学需求');
  log('筛选与重置交互通过');

  // 6. 后端动态下架（清空科目），刷新 H5 后展示缺失字段「科目」且不再请求大厅。
  log('步骤 6：后端动态下架后刷新页面');
  expectData(await apiRequest('PATCH', '/teacher/profile', { subjects: [] }, teacher.token), 200, '清空科目触发下架');
  const hallCountBeforeReload = requestCount('/api/teacher/requirements/hall');
  await cdp().send('Page.reload', { ignoreCache: true });
  await waitForPage('document.querySelector(".mini-listing-status--blocked") && document.querySelector(".mini-listing-status--blocked").textContent.includes("教员资料未完善（缺少：科目），暂未上架")', '刷新后展示仅缺科目的未上架原因');
  text = await bodyText();
  assert.ok(text.includes('账号状态') && text.includes('正常'), '刷新后应仍显示账号正常');
  assert.ok(text.includes('通过'), '刷新后应仍显示认证通过');
  assert.ok(text.includes('待补齐资料') && text.includes('科目'), '刷新后应展示待补齐资料');
  assert.equal(await cardCount(), 0, '动态下架后不应展示需求卡片');
  assert.equal(requestCount('/api/teacher/requirements/hall'), hallCountBeforeReload, '动态下架后刷新页面不应请求需求大厅');
  log('动态下架后刷新 H5 正确展示「缺少：科目」，未请求大厅');
  await screenshot('20261228_s02-05_05-delisted-after-reload.png');

  // 7. 退出登录后未知/家长角色保护。
  log('步骤 7：退出教员登录并检查匿名/家长保护');
  await clickButton('退出');
  await waitForPage('document.querySelector(".mini-auth-card") && document.body.innerText.includes("手机号登录")', '退出后回到登录页');
  assert.equal(await evaluate('localStorage.getItem("shiyu:user:accessToken") === null'), true, '退出后应清除本地访问令牌');
  const anonymousAfterLogout = await fetchFromPage('/api/teacher/requirements/hall', false);
  assert.equal(anonymousAfterLogout.status, 401, '退出登录后匿名访问需求大厅应返回 401');

  await loginInBrowser('家长', parentPhone);
  await waitForPage('document.querySelector(".mini-hero") && document.body.innerText.includes("孩子档案")', '家长登录后进入家长首页');
  assert.ok((await bodyText()).includes('让每一次找老师，都有清晰的下一步。'), '家长应进入家长工作台');
  assert.equal(await evaluate('document.querySelector(".mini-hall-card") === null && !document.body.innerText.includes("教员工作台")'), true, '家长页面不应出现教员需求大厅');
  const parentHall = await fetchFromPage('/api/teacher/requirements/hall', true);
  assert.equal(parentHall.status, 403, '家长令牌访问需求大厅应返回 403');
  assert.equal(parentHall.code, 'FORBIDDEN', '家长访问需求大厅错误码应为 FORBIDDEN');
  assert.equal(parentHall.message, '只有教员可以浏览需求大厅', '家长访问需求大厅错误提示应明确');
  log(`家长保护通过：家长进入家长工作台，直接调用需求大厅返回 403 ${parentHall.code}（${parentHall.message}）`);
  await screenshot('20261228_s02-05_06-parent-home.png');

  // 汇总网络请求（只保留关键接口）写入日志，便于复核。
  const keyRequests = networkRequests
    .filter((item) => item.pathname.startsWith('/api/teacher/') || item.pathname.startsWith('/api/auth/') || item.pathname.startsWith('/api/admin/'))
    .map((item) => `${item.method} ${item.pathname}`);
  log(`关键接口请求序列：${keyRequests.join(' -> ')}`);
  log('S02-05 H5 browser click test passed');
  fs.writeFileSync(logPath, `${logs.join('\n')}\n\n截图：\n${shots.map((item) => `- ${item}`).join('\n')}\n`, 'utf8');
  console.log(`浏览器验收日志已写入：${path.relative(root, logPath)}`);
} catch (error) {
  log(`FAILED: ${error?.stack || error}`);
  try {
    const text = typeof bodyText === 'function' ? await bodyText() : '';
    log(`失败时页面文本：${String(text).slice(0, 1500)}`);
  } catch {}
  fs.writeFileSync(logPath, `${logs.join('\n')}\n`, 'utf8');
  throw error;
} finally {
  try { cleanup.cdp?.close(); } catch {}
  for (const child of cleanup.children.reverse()) await killTree(child);
  if (cleanup.browser) await killTree(cleanup.browser);
  if (cleanup.profileDir) {
    try { fs.rmSync(cleanup.profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }); } catch {}
  }
}
