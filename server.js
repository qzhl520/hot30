/* ================================================================
   Hot30 — 服务器 (直接爬取百度热搜 + API代理)
   启动: node server.js
   ================================================================ */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const PORT = 3456;
const CACHE_TTL = 3 * 60 * 1000; // 3分钟缓存
const cache = {};

// ---- MIME ----
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

// ---- HTTP GET ----
function httpGet(url, opts = {}) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? https : http;
    const req = mod.get(url, {
      timeout: 10000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/json',
        ...opts.headers,
      },
    }, (res) => {
      // 跟随重定向
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        return httpGet(new URL(res.headers.location, url).href, opts).then(resolve).catch(reject);
      }
      if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve(body));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
  });
}

/* ---- 直爬百度热搜页面 ---- */
async function scrapeBaidu() {
  const html = await httpGet('https://top.baidu.com/board?tab=realtime');
  const items = [];

  // 用正则提取标题和热度
  const cardRegex = /<div class="category-wrap_iQLoo[^"]*">([\s\S]*?)<div class="hot-index_1BIJ/">([\d]+)<\/div>/g;
  let match, rank = 0;

  while ((match = cardRegex.exec(html)) !== null && rank < 30) {
    const block = match[1];
    const heatNum = match[2];

    // 提取标题
    const titleMatch = block.match(/<div class="c-single-text-ellipsis">(.+?)<\/div>/);
    if (!titleMatch) continue;

    const title = titleMatch[1].replace(/<[^>]+>/g, '').trim();
    if (!title || title.length < 2) continue;

    // 提取标签
    const tagMatch = block.match(/<span class="hot-tag_[^"]*">([^<]+)<\/span>/);
    const tag = tagMatch ? tagMatch[1] : '';

    rank++;
    const heat = parseInt(heatNum);
    const heatStr = heat > 10000 ? (heat / 10000).toFixed(0) + '万' : String(heat);

    items.push({ title, heat: heatStr, tag });
  }

  return items;
}

/* ---- 爬取 rshub.site ---- */
async function scrapeRshub(platform) {
  const html = await httpGet('https://www.rshub.site/');
  // 按平台区块提取
  const sectionMap = {
    weibo: /微博热搜[\s\S]*?(?=<div class="section|$)/,
    baidu: /百度热搜[\s\S]*?(?=<div class="section|$)/,
    zhihu: /知乎热搜[\s\S]*?(?=<div class="section|$)/,
    douyin: /抖音热榜[\s\S]*?(?=<div class="section|$)/,
    bilibili: /B站热搜[\s\S]*?(?=<div class="section|$)/,
    ithome: /IT之家[\s\S]*?(?=<div class="section|$)/,
    qqmusic: /QQ音乐[\s\S]*?(?=<div class="section|$)/,
    netease: /网易云音乐[\s\S]*?(?=<div class="section|$)/,
    maoyan: /猫眼票房[\s\S]*?(?=<div class="section|$)/,
    douban: /豆瓣[\s\S]*?(?=<div class="section|$)/,
    weread: /微信读书[\s\S]*?(?=<div class="section|$)/,
    tieba: /贴吧热议[\s\S]*?(?=<div class="section|$)/,
    hupu: /虎扑[\s\S]*?(?=<div class="section|$)/,
    toutiao: /头条[\s\S]*?(?=<div class="section|$)/,
  };

  const regex = sectionMap[platform];
  if (!regex) return null;

  const match = html.match(regex);
  if (!match) return null;

  const section = match[0];
  const items = [];
  const itemRegex = /<a[^>]*class="[^"]*item[^"]*"[^>]*>[\s\S]*?<span[^>]*class="[^"]*title[^"]*"[^>]*>([^<]+)<\/span>[\s\S]*?<span[^>]*class="[^"]*heat[^"]*"[^>]*>([^<]+)<\/span>/g;
  let m;
  while ((m = itemRegex.exec(section)) !== null && items.length < 30) {
    items.push({ title: m[1].trim(), heat: m[2].trim(), tag: '' });
  }
  return items.length > 0 ? items : null;
}

/* ---- API 代理源 ---- */
const API_SOURCES = {
  weibo:    ['https://api.vvhan.com/api/hotlist?type=wbHot'],
  zhihu:    ['https://api.vvhan.com/api/hotlist?type=zhihuHot'],
  douyin:   ['https://api.vvhan.com/api/hotlist?type=douyinHot'],
  bilibili: ['https://api.vvhan.com/api/hotlist?type=bili'],
  toutiao:  ['https://api.vvhan.com/api/hotlist?type=toutiao'],
};

function normalizeData(raw) {
  if (raw.success && raw.data && Array.isArray(raw.data)) {
    return raw.data.map((it) => ({
      title: it.name || it.word || it.title || '',
      heat: it.hot || it.hotScore || '',
      tag: '',
    }));
  }
  if (raw.code === 200 && raw.data && Array.isArray(raw.data)) {
    return raw.data.map((it) => ({
      title: it.name || it.word || it.title || '',
      heat: it.hot || it.hotScore || '',
      tag: it.tag || '',
    }));
  }
  return null;
}

async function fetchFromApi(platform) {
  const sources = API_SOURCES[platform] || [];
  for (const url of sources) {
    try {
      const raw = await httpGet(url);
      const data = JSON.parse(raw);
      const items = normalizeData(data);
      if (items && items.length > 0) return items;
    } catch (e) { /* 继续尝试下一个源 */ }
  }
  return null;
}

/* ---- 主获取逻辑 ---- */
async function getHotData(platform) {
  const now = Date.now();
  if (cache[platform] && (now - cache[platform].time) < CACHE_TTL) {
    return cache[platform].data;
  }

  let items = null;

  // 百度：直接爬取源站
  if (platform === 'baidu') {
    try {
      console.log('[Hot30] 🔍 爬取百度热搜...');
      items = await scrapeBaidu();
      if (items.length > 0) console.log(`[Hot30] ✅ 百度: ${items.length}条 (直爬)`);
    } catch (e) { console.warn('[Hot30] ❌ 百度直爬失败:', e.message); }
  }

  // rshub.site 爬取（覆盖大部分平台）
  if (!items || items.length === 0) {
    try {
      console.log(`[Hot30] 🌐 爬取 rshub: ${platform}`);
      items = await scrapeRshub(platform);
      if (items && items.length > 0) console.log(`[Hot30] ✅ rshub ${platform}: ${items.length}条`);
    } catch (e) { console.warn(`[Hot30] ❌ rshub ${platform}:`, e.message); }
  }

  // API 代理兜底
  if (!items || items.length === 0) {
    try {
      console.log(`[Hot30] 🔗 API代理: ${platform}`);
      items = await fetchFromApi(platform);
      if (items && items.length > 0) console.log(`[Hot30] ✅ ${platform}: ${items.length}条 (API)`);
    } catch (e) { console.warn(`[Hot30] ❌ ${platform} API失败:`, e.message); }
  }

  const result = {
    items: (items && items.length > 0) ? items.slice(0, 30) : [],
    time: new Date().toISOString(),
  };

  cache[platform] = { data: result, time: now };
  return result;
}

/* ---- 静态文件 ---- */
function serveStatic(req, res) {
  let filePath = req.url === '/' ? '/index.html' : req.url.split('?')[0];
  filePath = path.join(__dirname, filePath);
  if (!filePath.startsWith(__dirname)) { res.writeHead(403); return res.end('Forbidden'); }

  const ext = path.extname(filePath);
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not Found'); }
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'text/plain' });
    res.end(data);
  });
}

/* ---- 服务器 ---- */
const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  const url = new URL(req.url, `http://localhost:${PORT}`);

  // API 路由
  if (url.pathname.startsWith('/api/')) {
    const platform = url.pathname.replace('/api/', '');
    const valid = ['baidu','weibo','zhihu','douyin','bilibili','toutiao','ithome','qqmusic','netease','maoyan','douban','weread','tieba','hupu'];
    if (!valid.includes(platform)) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Unknown', platforms: valid }));
    }
    try {
      const data = await getHotData(platform);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // 清除缓存
  if (url.pathname === '/api/refresh') {
    Object.keys(cache).forEach((k) => delete cache[k]);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true }));
  }

  serveStatic(req, res);
});

server.listen(PORT, () => {
  console.log(`
╔══════════════════════════════════════════╗
║  🔥  Hot30 · 实时热搜服务器              ║
║  http://localhost:${PORT}                  ║
║                                          ║
║  百度热搜 — 直接爬取源站 (实时)          ║
║  其他平台 — API 代理获取                 ║
║  缓存 ${CACHE_TTL / 60000} 分钟 · /api/refresh 刷新 ║
╚══════════════════════════════════════════╝
`);
});
