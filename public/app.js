(() => {
  const STORAGE_KEY = 'iptv-viewer-credentials';

  const state = {
    creds: null, // { url, username, password }
    type: null, // 'live' | 'vod' | 'series'
    categories: [],
    activeCategoryId: 'all',
    streams: [],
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
    const gridEl = el('results-grid');
    const statusEl = el('results-status');
    gridEl.innerHTML = '';
    statusEl.textContent = 'Loading...';
    el('results-search').value = '';

    try {
      const params = new URLSearchParams({ ...state.creds, type: state.type, category_id: categoryId });
      const res = await fetch(`/api/streams?${params}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load results');
      state.streams = data;
      renderResults(data);
    } catch (err) {
      statusEl.textContent = `Error: ${err.message}`;
    }
  }

  let searchDebounceTimer = null;
  el('results-search').addEventListener('input', (e) => {
    const q = e.target.value;
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => filterResultsView(q), 80);
  });

  function filterResultsView(query) {
    const q = query.trim().toLowerCase();
    const cards = el('results-grid').querySelectorAll('.result-card');
    let visibleCount = 0;
    cards.forEach((card) => {
      const match = !q || card.dataset.search.includes(q);
      card.classList.toggle('hidden', !match);
      if (match) visibleCount += 1;
    });
    el('results-status').textContent = `${visibleCount} item${visibleCount === 1 ? '' : 's'}`;
  }

  function renderResults(items) {
    const gridEl = el('results-grid');
    const statusEl = el('results-status');
    statusEl.textContent = `${items.length} item${items.length === 1 ? '' : 's'}`;

    if (!items.length) {
      gridEl.innerHTML = '';
      return;
    }

    gridEl.innerHTML = items.map((item) => buildCard(item)).join('');

    gridEl.querySelectorAll('.result-card').forEach((card) => {
      card.addEventListener('click', () => {
        const idKey = state.type === 'series' ? 'series_id' : 'stream_id';
        const itemId = card.dataset.itemId;
        const item = items.find((i) => String(i[idKey]) === itemId);
        if (!item) return;
        if (state.type === 'vod') openMovieModal(item);
        else if (state.type === 'series') openSeriesModal(item);
        else if (state.type === 'live') openLiveModal(item);
      });
    });
  }

  function buildCard(item) {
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
      ? `<img src="${escapeAttr(thumb)}" alt="" loading="lazy" onload="this.classList.add('loaded')" onerror="this.parentElement.innerHTML='<span class=\\'placeholder\\'>🎬</span>'" />`
      : `<span class="placeholder">🎬</span>`;

    const itemId = type === 'series' ? item.series_id : item.stream_id;
    const searchAttr = escapeAttr(name.toLowerCase());

    return `
      <div class="result-card" data-item-id="${escapeAttr(itemId)}" data-search="${searchAttr}">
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
    el('modal-play-btn').classList.remove('hidden');
    DETAIL_FIELD_IDS.forEach((id) => el(id).classList.remove('hidden'));
    stopPlayback();
    state.currentStream = null;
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
    el('modal-play-btn').classList.add('hidden');
    el('modal-detail-duration').classList.add('hidden');
    const episodesEl = el('modal-episodes');
    episodesEl.classList.remove('hidden');
    episodesEl.innerHTML = 'Loading episodes...';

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

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function escapeAttr(str) {
    return escapeHtml(str);
  }

  function init() {
    initLoginForm();
    initTiles();
    showScreen(loginScreen);
  }

  init();
})();
