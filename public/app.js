(() => {
  const STORAGE_KEY = 'iptv-viewer-credentials';

  const state = {
    creds: null, // { url, username, password }
    type: null, // 'live' | 'vod' | 'series'
    categories: [],
    activeCategoryId: 'all',
    streams: [],
    filteredItems: [],
    itemsById: new Map(),
  };

  const GRID_GAP = 20;
  const MIN_CARD_WIDTH = 165;
  const CARD_INFO_HEIGHT = 58;
  const RENDER_BUFFER_ROWS = 3;

  const grid = {
    columns: 1,
    rowHeight: 300,
    totalRows: 0,
    renderedStart: -1,
    renderedEnd: -1,
  };

  const el = (id) => document.getElementById(id);

  const loginScreen = el('login-screen');
  const tileScreen = el('tile-screen');
  const browseScreen = el('browse-screen');

  function showScreen(screen) {
    [loginScreen, tileScreen, browseScreen].forEach((s) => s.classList.add('hidden'));
    screen.classList.remove('hidden');
  }

  function loadSavedCreds() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  function persistCreds(creds, save) {
    if (save) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(creds));
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  }

  async function attemptLogin(creds) {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(creds),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Login failed');
    return data;
  }

  function initLoginForm() {
    const saved = loadSavedCreds();
    if (saved) {
      el('field-url').value = saved.url || '';
      el('field-user').value = saved.username || '';
      el('field-pass').value = saved.password || '';
      el('field-save').checked = true;
    }

    el('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const creds = {
        url: el('field-url').value.trim(),
        username: el('field-user').value.trim(),
        password: el('field-pass').value.trim(),
      };
      const save = el('field-save').checked;
      const btn = el('login-btn');
      const errorEl = el('login-error');
      errorEl.textContent = '';
      btn.disabled = true;
      btn.textContent = 'Connecting...';
      try {
        const result = await attemptLogin(creds);
        state.creds = creds;
        persistCreds(creds, save);
        const info = result.userInfo || {};
        el('account-label').textContent = info.username
          ? `${info.username} · expires ${info.exp_date ? new Date(info.exp_date * 1000).toLocaleDateString() : 'n/a'}`
          : '';
        showScreen(tileScreen);
      } catch (err) {
        errorEl.textContent = err.message;
      } finally {
        btn.disabled = false;
        btn.textContent = 'Connect';
      }
    });
  }

  function initTiles() {
    document.querySelectorAll('.tile').forEach((tile) => {
      tile.addEventListener('click', () => openBrowse(tile.dataset.type));
    });
  }

  function logout() {
    localStorage.removeItem(STORAGE_KEY);
    state.creds = null;
    el('field-pass').value = '';
    el('field-save').checked = false;
    showScreen(loginScreen);
  }

  el('logout-btn').addEventListener('click', logout);
  el('logout-btn-2').addEventListener('click', logout);
  el('back-btn').addEventListener('click', () => showScreen(tileScreen));

  const TYPE_LABELS = { live: 'Live TV', vod: 'Movies', series: 'Series' };

  async function openBrowse(type) {
    state.type = type;
    state.activeCategoryId = 'all';
    el('browse-title').textContent = TYPE_LABELS[type];
    showScreen(browseScreen);
    el('category-search').value = '';
    el('results-search').value = '';
    el('category-list').innerHTML = '<li class="all-item active" data-id="all">ALL</li>';
    el('results-grid').innerHTML = '';
    el('results-status').textContent = 'Loading categories...';

    try {
      const params = new URLSearchParams({ ...state.creds, type });
      const res = await fetch(`/api/categories?${params}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load categories');
      state.categories = data
        .map((c) => ({ id: String(c.category_id), name: c.category_name || 'Unnamed' }))
        .sort((a, b) => a.name.localeCompare(b.name));
      renderCategoryList();
      loadStreams('all');
    } catch (err) {
      el('results-status').textContent = `Error: ${err.message}`;
    }
  }

  function renderCategoryList(filter = '') {
    const listEl = el('category-list');
    const q = filter.trim().toLowerCase();
    const filtered = state.categories.filter((c) => c.name.toLowerCase().includes(q));

    const allLi = `<li class="all-item ${state.activeCategoryId === 'all' ? 'active' : ''}" data-id="all">ALL</li>`;
    const rest = filtered
      .map(
        (c) =>
          `<li class="${state.activeCategoryId === c.id ? 'active' : ''}" data-id="${c.id}">${escapeHtml(c.name)}</li>`
      )
      .join('');

    listEl.innerHTML = (q ? '' : allLi) + rest;

    listEl.querySelectorAll('li').forEach((li) => {
      li.addEventListener('click', () => {
        state.activeCategoryId = li.dataset.id;
        renderCategoryList(el('category-search').value);
        loadStreams(li.dataset.id);
      });
    });
  }

  el('category-search').addEventListener('input', (e) => {
    renderCategoryList(e.target.value);
  });

  async function loadStreams(categoryId) {
    const statusEl = el('results-status');
    el('results-grid').innerHTML = '';
    statusEl.textContent = 'Loading...';
    el('results-search').value = '';
    el('results-pane').scrollTop = 0;

    try {
      const params = new URLSearchParams({ ...state.creds, type: state.type, category_id: categoryId });
      const res = await fetch(`/api/streams?${params}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load results');

      const idKey = state.type === 'series' ? 'series_id' : 'stream_id';
      const itemsById = new Map();
      for (const item of data) {
        item._searchName = (item.name || '').toLowerCase();
        itemsById.set(String(item[idKey]), item);
      }
      state.itemsById = itemsById;
      state.streams = data;
      state.filteredItems = data;

      computeGridMetrics();
      renderVirtualGrid(true);
    } catch (err) {
      statusEl.textContent = `Error: ${err.message}`;
    }
  }

  el('results-search').addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    state.filteredItems = q ? state.streams.filter((item) => item._searchName.includes(q)) : state.streams;
    el('results-pane').scrollTop = 0;
    renderVirtualGrid(true);
  });

  function computeGridMetrics() {
    const containerWidth = el('results-grid').clientWidth || 1;
    const columns = Math.max(1, Math.floor((containerWidth + GRID_GAP) / (MIN_CARD_WIDTH + GRID_GAP)));
    const cardWidth = (containerWidth - (columns - 1) * GRID_GAP) / columns;
    const thumbHeight = cardWidth * 1.5; // matches the 2:3 poster aspect ratio
    grid.columns = columns;
    grid.rowHeight = thumbHeight + CARD_INFO_HEIGHT + GRID_GAP;
  }

  function renderVirtualGrid(force = false) {
    const items = state.filteredItems;
    const gridEl = el('results-grid');
    const paneEl = el('results-pane');

    el('results-status').textContent = `${items.length} item${items.length === 1 ? '' : 's'}`;

    grid.totalRows = Math.ceil(items.length / grid.columns) || 0;

    if (!items.length) {
      grid.renderedStart = -1;
      grid.renderedEnd = -1;
      gridEl.innerHTML = '';
      return;
    }

    const scrollTop = paneEl.scrollTop;
    const viewportHeight = paneEl.clientHeight;

    let startRow = Math.floor(scrollTop / grid.rowHeight) - RENDER_BUFFER_ROWS;
    let endRow = Math.ceil((scrollTop + viewportHeight) / grid.rowHeight) + RENDER_BUFFER_ROWS;
    startRow = Math.max(0, startRow);
    endRow = Math.min(grid.totalRows - 1, endRow);

    const startIndex = startRow * grid.columns;
    const endIndex = Math.min(items.length, (endRow + 1) * grid.columns);

    if (!force && startIndex === grid.renderedStart && endIndex === grid.renderedEnd) {
      return;
    }
    grid.renderedStart = startIndex;
    grid.renderedEnd = endIndex;

    const topSpacerHeight = startRow * grid.rowHeight;
    const bottomSpacerHeight = Math.max(0, (grid.totalRows - endRow - 1) * grid.rowHeight);

    const cardsHtml = items
      .slice(startIndex, endIndex)
      .map((item, i) => buildCard(item, force, i))
      .join('');

    gridEl.innerHTML =
      `<div class="grid-spacer" style="height:${topSpacerHeight}px"></div>` +
      cardsHtml +
      `<div class="grid-spacer" style="height:${bottomSpacerHeight}px"></div>`;
  }

  let scrollRafPending = false;
  el('results-pane').addEventListener('scroll', () => {
    if (scrollRafPending) return;
    scrollRafPending = true;
    requestAnimationFrame(() => {
      scrollRafPending = false;
      renderVirtualGrid();
    });
  });

  window.addEventListener('resize', () => {
    computeGridMetrics();
    renderVirtualGrid(true);
  });

  el('results-grid').addEventListener('click', (e) => {
    const card = e.target.closest('.result-card');
    if (!card) return;
    const item = state.itemsById.get(card.dataset.itemId);
    if (!item) return;
    if (state.type === 'vod') openMovieModal(item);
    else if (state.type === 'series') openSeriesModal(item);
    else if (state.type === 'live') openLiveModal(item);
  });

  function buildCard(item, animate, index) {
    const type = state.type;
    const name = item.name || 'Untitled';
    const thumb = type === 'series' ? item.cover : item.stream_icon;

    let detail = '';
    if (type === 'live') {
      detail = item.epg_channel_id || 'Live channel';
    } else if (type === 'vod') {
      const parts = [];
      if (item.rating && Number(item.rating) > 0) parts.push(`★ ${item.rating}`);
      if (item.container_extension) parts.push(item.container_extension.toUpperCase());
      detail = parts.join(' · ') || 'Movie';
    } else if (type === 'series') {
      const parts = [];
      if (item.rating && Number(item.rating) > 0) parts.push(`★ ${item.rating}`);
      if (item.releaseDate) parts.push(item.releaseDate);
      detail = parts.join(' · ') || 'Series';
    }

    const thumbHtml = thumb
      ? `<img src="${escapeAttr(thumb)}" alt="" loading="lazy" onload="this.classList.add('loaded')" onerror="this.parentElement.innerHTML='<span class=\\'placeholder\\'>🎬</span>'" /><span class="play-glyph">&#9658;</span>`
      : `<span class="placeholder">🎬</span>`;

    const itemId = type === 'series' ? item.series_id : item.stream_id;
    const cardClass = animate ? 'result-card card-enter' : 'result-card';
    const styleAttr = animate ? ` style="--enter-delay:${Math.min(index, 24) * 18}ms"` : '';

    return `
      <div class="${cardClass}"${styleAttr} data-item-id="${escapeAttr(itemId)}">
        <div class="result-thumb">${thumbHtml}</div>
        <div class="result-info">
          <p class="result-name" title="${escapeAttr(name)}">${escapeHtml(name)}</p>
          <p class="result-detail">${escapeHtml(detail)}</p>
        </div>
      </div>
    `;
  }

  function formatDuration(durationStr, durationSecs) {
    // Prefer the HH:MM:SS string - duration_secs is unreliable for some entries.
    let totalSecs = 0;
    if (typeof durationStr === 'string' && /^\d{1,2}:\d{2}:\d{2}$/.test(durationStr.trim())) {
      const [h, m, s] = durationStr.trim().split(':').map(Number);
      totalSecs = h * 3600 + m * 60 + s;
    } else {
      totalSecs = Number(durationSecs) || 0;
    }
    if (!totalSecs || totalSecs <= 0) return 'N/A';
    const h = Math.floor(totalSecs / 3600);
    const m = Math.round((totalSecs % 3600) / 60);
    if (h <= 0) return `${m}m`;
    return `${h}h ${m}m`;
  }

  function renderStars(rating) {
    const r = Math.round(Number(rating) / 2) || 0; // rating is often out of 10
    if (!r) return 'No rating';
    return '★'.repeat(Math.min(r, 5)) + '☆'.repeat(Math.max(0, 5 - r));
  }

  const DETAIL_FIELD_IDS = [
    'modal-detail-director',
    'modal-detail-release',
    'modal-detail-duration',
    'modal-detail-genre',
    'modal-detail-cast',
    'modal-detail-plot',
  ];

  function resetModal() {
    const modal = el('movie-modal');
    modal.classList.remove('hidden');
    el('modal-error').textContent = '';
    el('modal-stars').textContent = '';
    el('modal-plot').textContent = '';
    el('modal-episodes').classList.add('hidden');
    el('modal-episodes').innerHTML = '';
    el('modal-play-btn').classList.add('hidden');
    el('modal-vlc-btn').classList.add('hidden');
    el('modal-details').classList.add('hidden');
    el('modal-loading').classList.remove('hidden');
    DETAIL_FIELD_IDS.forEach((id) => el(id).classList.remove('hidden'));
    stopPlayback();
    state.currentStream = null;
  }

  function showModalReady({ showPlay = true, showVlc = true } = {}) {
    el('modal-loading').classList.add('hidden');
    el('modal-details').classList.remove('hidden');
    if (showPlay) el('modal-play-btn').classList.remove('hidden');
    if (showVlc) el('modal-vlc-btn').classList.remove('hidden');
  }

  async function openMovieModal(movie) {
    resetModal();
    el('modal-name').textContent = movie.name || 'Untitled';
    el('modal-thumb-img').src = movie.stream_icon || '';
    el('modal-director').textContent = 'N/A';
    el('modal-release').textContent = 'N/A';
    el('modal-duration').textContent = 'N/A';
    el('modal-genre').textContent = 'N/A';
    el('modal-cast').textContent = 'N/A';

    try {
      const params = new URLSearchParams({ ...state.creds, vod_id: movie.stream_id });
      const res = await fetch(`/api/vod-info?${params}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load movie details');

      const info = data.info || {};
      const movieData = data.movie_data || {};

      el('modal-director').textContent = info.director || 'N/A';
      el('modal-release').textContent = info.releasedate || info.release_date || 'N/A';
      el('modal-duration').textContent = formatDuration(info.duration, info.duration_secs);
      el('modal-genre').textContent = info.genre || 'N/A';
      el('modal-cast').textContent = info.cast || info.actors || 'N/A';
      el('modal-stars').textContent = renderStars(info.rating);
      if (info.movie_image || info.cover_big) {
        el('modal-thumb-img').src = info.movie_image || info.cover_big;
      }

      state.currentStream = {
        type: 'vod',
        streamId: movieData.stream_id || movie.stream_id,
        ext: movieData.container_extension || movie.container_extension || 'mp4',
      };
    } catch (err) {
      el('modal-error').textContent = err.message;
      state.currentStream = {
        type: 'vod',
        streamId: movie.stream_id,
        ext: movie.container_extension || 'mp4',
      };
    } finally {
      showModalReady();
    }
  }

  function openLiveModal(channel) {
    resetModal();
    el('modal-name').textContent = channel.name || 'Untitled';
    el('modal-thumb-img').src = channel.stream_icon || '';
    el('modal-stars').textContent = '';
    DETAIL_FIELD_IDS.forEach((id) => el(id).classList.add('hidden'));

    state.currentStream = {
      type: 'live',
      streamId: channel.stream_id,
      ext: 'm3u8',
    };
    showModalReady();
  }

  async function openSeriesModal(series) {
    resetModal();
    el('modal-name').textContent = series.name || 'Untitled';
    el('modal-thumb-img').src = series.cover || '';
    el('modal-director').textContent = 'N/A';
    el('modal-release').textContent = 'N/A';
    el('modal-duration').textContent = 'N/A';
    el('modal-genre').textContent = 'N/A';
    el('modal-cast').textContent = 'N/A';
    el('modal-detail-duration').classList.add('hidden');
    const episodesEl = el('modal-episodes');
    episodesEl.classList.remove('hidden');
    episodesEl.innerHTML = '';

    try {
      const params = new URLSearchParams({ ...state.creds, series_id: series.series_id });
      const res = await fetch(`/api/series-info?${params}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load series details');

      const info = data.info || {};
      el('modal-director').textContent = info.director || 'N/A';
      el('modal-release').textContent = info.releasedate || info.release_date || 'N/A';
      el('modal-genre').textContent = info.genre || 'N/A';
      el('modal-cast').textContent = info.cast || info.actors || 'N/A';
      el('modal-stars').textContent = renderStars(info.rating);
      el('modal-plot').textContent = info.plot || '';
      if (info.cover || info.cover_big) {
        el('modal-thumb-img').src = info.cover_big || info.cover;
      }

      renderEpisodeList(data.episodes || {});
    } catch (err) {
      el('modal-error').textContent = err.message;
      episodesEl.innerHTML = '';
    } finally {
      showModalReady({ showPlay: false, showVlc: false });
    }
  }

  function renderEpisodeList(episodesBySeason) {
    const episodesEl = el('modal-episodes');
    const seasonNums = Object.keys(episodesBySeason).sort((a, b) => Number(a) - Number(b));

    if (!seasonNums.length) {
      episodesEl.innerHTML = '<p class="error-text">No episodes found.</p>';
      return;
    }

    episodesEl.innerHTML = seasonNums
      .map((seasonNum) => {
        const episodes = episodesBySeason[seasonNum] || [];
        const items = episodes
          .map((ep) => {
            const label = `${ep.episode_num ? `E${ep.episode_num}` : ''} ${ep.title || 'Episode'}`.trim();
            const ext = (ep.container_extension || 'mp4');
            return `<li class="episode-item" data-stream-id="${escapeAttr(ep.id)}" data-ext="${escapeAttr(ext)}">${escapeHtml(label)}</li>`;
          })
          .join('');
        return `<div class="season-block"><h4>Season ${escapeHtml(seasonNum)}</h4><ul>${items}</ul></div>`;
      })
      .join('');

    episodesEl.querySelectorAll('.episode-item').forEach((li) => {
      li.addEventListener('click', () => {
        episodesEl.querySelectorAll('.episode-item').forEach((n) => n.classList.remove('active'));
        li.classList.add('active');
        state.currentStream = {
          type: 'series',
          streamId: li.dataset.streamId,
          ext: li.dataset.ext,
        };
        el('modal-vlc-btn').classList.remove('hidden');
        playCurrentStream();
      });
    });
  }

  function stopPlayback() {
    const player = el('modal-player');
    player.pause();
    player.removeAttribute('src');
    player.load();
    el('modal-player-wrap').classList.add('hidden');
  }

  function closeMovieModal() {
    stopPlayback();
    el('movie-modal').classList.add('hidden');
  }

  el('modal-close-btn').addEventListener('click', closeMovieModal);
  el('movie-modal').addEventListener('click', (e) => {
    if (e.target.id === 'movie-modal') closeMovieModal();
  });

  function playCurrentStream() {
    const info = state.currentStream;
    if (!info) return;
    const params = new URLSearchParams({
      ...state.creds,
      type: info.type,
      stream_id: info.streamId,
      ext: info.ext,
    });
    const player = el('modal-player');
    player.src = `/api/stream?${params}`;
    el('modal-player-wrap').classList.remove('hidden');
    player.play().catch(() => {});
  }

  el('modal-play-btn').addEventListener('click', playCurrentStream);

  const STREAM_PATHS = { live: 'live', vod: 'movie', series: 'series' };

  function buildDirectStreamUrl(info) {
    let base = state.creds.url.trim();
    if (!/^https?:\/\//i.test(base)) base = 'http://' + base;
    base = base.replace(/\/+$/, '');
    const path = STREAM_PATHS[info.type] || 'movie';
    const suffix = info.ext ? `.${info.ext}` : '';
    return `${base}/${path}/${encodeURIComponent(state.creds.username)}/${encodeURIComponent(state.creds.password)}/${encodeURIComponent(info.streamId)}${suffix}`;
  }

  function downloadM3u(url, name) {
    const content = `#EXTM3U\n#EXTINF:-1,${name}\n${url}\n`;
    const blob = new Blob([content], { type: 'audio/x-mpegurl' });
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = `${(name || 'stream').replace(/[^\w\-]+/g, '_')}.m3u`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
  }

  el('modal-vlc-btn').addEventListener('click', async () => {
    const info = state.currentStream;
    if (!info) return;
    const url = buildDirectStreamUrl(info);
    const name = el('modal-name').textContent || 'stream';
    const btn = el('modal-vlc-btn');
    const originalLabel = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Opening VLC...';
    try {
      const res = await fetch('/api/open-vlc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      if (!res.ok) throw new Error('VLC not found on this machine');
    } catch {
      downloadM3u(url, name);
    } finally {
      btn.disabled = false;
      btn.textContent = originalLabel;
    }
  });

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function escapeAttr(str) {
    return escapeHtml(str);
  }

  const RIPPLE_SELECTOR =
    '.tile, .result-card, .play-btn, .vlc-btn, #login-btn, .link-btn, .modal-close, #category-list li, .episode-item';

  document.addEventListener('pointerdown', (e) => {
    const target = e.target.closest(RIPPLE_SELECTOR);
    if (!target) return;
    const rect = target.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height) * 1.8;
    const ripple = document.createElement('span');
    ripple.className = 'ripple';
    ripple.style.width = `${size}px`;
    ripple.style.height = `${size}px`;
    ripple.style.left = `${e.clientX - rect.left - size / 2}px`;
    ripple.style.top = `${e.clientY - rect.top - size / 2}px`;
    const computedPosition = getComputedStyle(target).position;
    if (computedPosition === 'static') target.style.position = 'relative';
    target.appendChild(ripple);
    ripple.addEventListener('animationend', () => ripple.remove(), { once: true });
  });

  const SPOTLIGHT_SELECTOR = '.tile, .result-card';

  document.addEventListener('pointermove', (e) => {
    const target = e.target.closest(SPOTLIGHT_SELECTOR);
    if (!target) return;
    const rect = target.getBoundingClientRect();
    target.style.setProperty('--spot-x', `${e.clientX - rect.left}px`);
    target.style.setProperty('--spot-y', `${e.clientY - rect.top}px`);
  });

  function init() {
    initLoginForm();
    initTiles();
    showScreen(loginScreen);
  }

  init();
})();
