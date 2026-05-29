/* ================================================================
   Hot30 — 主逻辑 (标签切换 / 列表渲染 / 详情 / 刷新)
   ================================================================ */

(function () {
  'use strict';

  /* ---- DOM 引用 ---- */
  const $ = (id) => document.getElementById(id);

  const tabBar          = $('tab-bar');
  const hotlistContainer = $('hotlist-container');
  const skeletonList    = $('skeleton-list');
  const hotlistTitle    = $('hotlist-title');
  const hotlistCount    = $('hotlist-count');
  const headerTime      = $('header-time');
  const footerStatus    = $('footer-status');
  const refreshBtn      = $('refresh-btn');
  const detailPanel     = $('detail-panel');
  const detailPlaceholder = $('detail-placeholder');
  const detailContent   = $('detail-content');
  const detailSource    = $('detail-source');
  const detailTitle     = $('detail-title');
  const detailClose     = $('detail-close');
  const detailRankBadge = $('detail-rank-badge');
  const detailHeatVal   = $('detail-heat-val');
  const detailHeatTag   = $('detail-heat-tag');
  const detailLinkBtn1  = $('detail-link-btn1');
  const detailLinkBtn2  = $('detail-link-btn2');
  const detailFrame     = $('detail-frame');

  /* ---- 状态 ---- */
  let currentPlatform = 'weibo';
  let currentItemIndex = -1;
  let isLoading = false;

  /* ---- 初始化 ---- */
  function init() {
    updateTime();
    setInterval(updateTime, 30000);

    // 标签点击
    tabBar.addEventListener('click', (e) => {
      const tab = e.target.closest('.tab');
      if (!tab) return;
      switchPlatform(tab.dataset.platform);
    });

    // 列表点击（事件委托）
    hotlistContainer.addEventListener('click', (e) => {
      const item = e.target.closest('.hot-item');
      if (!item) return;
      const idx = parseInt(item.dataset.index);
      openDetail(idx);
    });

    // 详情关闭
    detailClose.addEventListener('click', closeDetail);

    // 刷新按钮
    refreshBtn.addEventListener('click', refresh);

    // 初始加载
    loadPlatform(currentPlatform);
  }

  /* ---- 平台切换 ---- */
  function switchPlatform(platform) {
    if (platform === currentPlatform && !isLoading) return;
    currentPlatform = platform;

    // 更新标签状态
    tabBar.querySelectorAll('.tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.platform === platform);
    });

    // 关闭详情
    closeDetail();

    // 加载
    loadPlatform(platform);
  }

  /* ---- 加载平台数据 ---- */
  async function loadPlatform(platform) {
    isLoading = true;

    // 显示骨架屏
    showSkeleton();

    // 模拟网络延迟（接入真实 API 时改为 fetch）
    const data = await fetchData(platform);

    // 更新标题
    const meta = HOT_DATA[platform];
    hotlistTitle.textContent = `${meta.icon} ${meta.name}`;
    const heatLabel = PLATFORM_META[platform]?.heatLabel || '热度';
    hotlistCount.textContent = `${data.items.length}条 · ${heatLabel}`;

    // 显示更新时间
    if (data.updated) {
      headerTime.textContent = `更新 ${data.updated.split(' ')[1] || data.updated}`;
      footerStatus.textContent = `数据更新于 ${data.updated}`;
    }

    // 渲染列表
    renderList(data.items);
    isLoading = false;
    footerStatus.textContent = '数据实时更新';
  }

  /* ---- 获取数据（直连API → 本地代理 → 内置数据 三级回退） ---- */
  async function fetchData(platform) {
    // 第1步: 浏览器直接调用公开 API（最快，无需服务器）
    try {
      const url = API_ENDPOINTS[platform];
      const resp = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (resp.ok) {
        const json = await resp.json();
        const items = normalizeApiResponse(json, platform);
        if (items && items.length > 0) {
          footerStatus.textContent = '🔥 实时热搜';
          return { items: items.slice(0, 30) };
        }
      }
    } catch (err) {
      console.warn(`[Hot30] 直连失败 (${platform}): ${err.message}`);
    }

    // 第2步: 走本地代理 server.js（需先运行 node server.js）
    if (typeof API_PROXY !== 'undefined' && API_PROXY[platform]) {
      try {
        const resp = await fetch(API_PROXY[platform], { signal: AbortSignal.timeout(8000) });
        if (resp.ok) {
          const json = await resp.json();
          if (json.items && json.items.length > 0) {
            footerStatus.textContent = `🔄 代理 · ${new Date(json.time).toLocaleTimeString('zh-CN', {hour:'2-digit',minute:'2-digit'})}`;
            return { items: json.items.slice(0, 30) };
          }
        }
      } catch (err) {
        console.warn(`[Hot30] 代理不可用 (${platform}): ${err.message}`);
      }
    }

    // 第3步: 回退内置演示数据
    await sleep(300 + Math.random() * 400);
    footerStatus.textContent = '📋 内置数据';
    return HOT_DATA[platform];
  }

  /* ---- 标准化 API 响应（兼容多种 API 格式） ---- */
  function normalizeApiResponse(json, platform) {
    // vvhan 格式: { success: true, data: [{ name, hot }] }
    if (json.success && json.data && Array.isArray(json.data)) {
      return json.data.map((it) => ({
        title: it.name || it.word || it.title || it.query || '',
        heat: it.hot || it.hotScore || it.num || it.view || '',
        tag: it.tag || it.label || '',
      }));
    }
    // tenapi 格式: { code: 200, data: [{ name, hot, url }] }
    if (json.code === 200 && json.data && Array.isArray(json.data)) {
      return json.data.map((it) => ({
        title: it.name || it.word || it.title || it.query || '',
        heat: it.hot || it.hotScore || it.num || it.view || '',
        tag: it.tag || it.label || '',
      }));
    }
    // 通用格式: { data: [...] }
    if (json.data && Array.isArray(json.data)) {
      return json.data.map((it) => ({
        title: it.word || it.title || it.name || it.query || '',
        heat: it.heat || it.hotScore || it.num || it.hot || '',
        tag: it.tag || '',
      }));
    }
    // 数组格式: [...]
    if (Array.isArray(json)) {
      return json.map((it) => ({
        title: it.word || it.title || it.name || it.query || '',
        heat: it.heat || it.hotScore || it.num || it.hot || '',
        tag: it.tag || it.label || '',
      }));
    }
    // { items: [...] }
    if (json.items && Array.isArray(json.items)) return json.items;
    return null;
  }

  /* ---- 骨架屏 ---- */
  function showSkeleton() {
    skeletonList.style.display = '';
    hotlistContainer.querySelectorAll('.hot-item').forEach((el) => el.remove());
    if (!skeletonList.children.length) {
      skeletonList.innerHTML = Array.from({ length: 8 }, () => `
        <div class="skeleton-item">
          <div class="skeleton-rank"></div>
          <div class="skeleton-text"></div>
          <div class="skeleton-heat"></div>
        </div>
      `).join('');
    }
  }

  function hideSkeleton() {
    skeletonList.style.display = 'none';
    skeletonList.innerHTML = '';
  }

  /* ---- 渲染列表 ---- */
  function renderList(items) {
    hideSkeleton();

    if (!items || items.length === 0) {
      hotlistContainer.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">📭</div>
          <div class="empty-text">暂无热搜数据</div>
        </div>`;
      return;
    }

    hotlistContainer.innerHTML = items.map((item, i) => {
      const rankClass = i === 0 ? 'r1' : i === 1 ? 'r2' : i === 2 ? 'r3' : '';
      const heatPercent = Math.max(10, 100 - i * 2.8);
      const isActive = i === currentItemIndex ? ' active-item' : '';

      return `
        <div class="hot-item${isActive}" data-index="${i}">
          <div class="hot-rank ${rankClass}">${i + 1}</div>
          <div class="hot-info">
            <div class="hot-title-text">${escapeHtml(item.title)}</div>
            <div class="hot-meta-row">
              ${item.heat ? `<span class="hot-heat-badge">🔥 ${item.heat}</span>` : ''}
              ${item.tag ? `<span class="hot-tag">${item.tag}</span>` : ''}
            </div>
          </div>
          <div class="hot-heat-bar">
            <div class="hot-heat-fill" style="width:${heatPercent}%"></div>
          </div>
        </div>
      `;
    }).join('');

    // 恢复高亮
    if (currentItemIndex >= 0 && currentItemIndex < items.length) {
      const activeEl = hotlistContainer.querySelector(`[data-index="${currentItemIndex}"]`);
      if (activeEl) activeEl.classList.add('active-item');
    }
  }

  /* ---- 打开详情 ---- */
  function openDetail(index) {
    const data = HOT_DATA[currentPlatform];
    if (!data || index < 0 || index >= data.items.length) return;

    currentItemIndex = index;

    // 更新列表高亮
    hotlistContainer.querySelectorAll('.hot-item').forEach((el) => {
      el.classList.toggle('active-item', parseInt(el.dataset.index) === index);
    });

    const item = data.items[index];
    const meta = PLATFORM_META[currentPlatform];
    const searchQuery = encodeURIComponent(item.title);
    const searchUrl = meta.searchUrl + searchQuery;

    // 排名图标
    const rankEmojis = ['🥇','🥈','🥉','4️⃣','5️⃣','6️⃣','7️⃣','8️⃣','9️⃣','🔟'];
    const rankStr = index < 10 ? rankEmojis[index] : `#${index + 1}`;

    // 标签样式
    const tagClass = item.tag === '热' || item.tag === '爆' || item.tag === '热门' || item.tag === '热议'
      ? 'hot' : item.tag === '新' ? 'new' : 'top';

    // 填充详情面板
    detailPlaceholder.style.display = 'none';
    detailContent.style.display = 'flex';
    detailSource.textContent = `${meta.icon} ${meta.name}`;
    detailRankBadge.textContent = rankStr;
    detailTitle.textContent = item.title;
    detailHeatVal.textContent = item.heat ? `🔥 ${item.heat}` : '';
    detailHeatTag.textContent = item.tag || '';
    detailHeatTag.className = `detail-heat-tag ${tagClass}`;
    detailHeatTag.style.display = item.tag ? '' : 'none';

    // 搜索链接
    detailLinkBtn1.href = searchUrl;
    detailLinkBtn2.href = `https://${meta.referrer}`;

    // 内嵌 Bing 搜索结果（Bing 允许 iframe 嵌入）
    detailFrame.src = `https://www.bing.com/search?q=${searchQuery}`;

    // 移动端滚动到面板
    if (window.innerWidth <= 900) {
      detailPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  /* ---- 关闭详情 ---- */
  function closeDetail() {
    currentItemIndex = -1;
    detailPlaceholder.style.display = 'flex';
    detailContent.style.display = 'none';
    detailFrame.src = '';

    // 清除列表高亮
    hotlistContainer.querySelectorAll('.hot-item.active-item').forEach((el) => {
      el.classList.remove('active-item');
    });
  }

  /* ---- 刷新 ---- */
  function refresh() {
    if (isLoading) return;
    closeDetail();
    loadPlatform(currentPlatform);
  }

  /* ---- 时间更新 ---- */
  function updateTime() {
    const now = new Date();
    const str = now.toLocaleString('zh-CN', {
      month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit',
    });
    headerTime.textContent = `更新 ${str}`;
  }

  /* ---- 工具 ---- */
  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  /* ---- 启动 ---- */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
