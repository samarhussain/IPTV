const express = require('express');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function buildBase(rawUrl) {
  let u = rawUrl.trim();
  if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
  u = u.replace(/\/+$/, '');
  return u;
}

const UPSTREAM_USER_AGENT = 'VLC/3.0.18 LibVLC/3.0.18';

async function fetchJson(targetUrl) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(targetUrl, {
      signal: controller.signal,
      headers: { 'User-Agent': UPSTREAM_USER_AGENT },
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Upstream responded ${res.status}`);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new Error('Upstream did not return valid JSON (check URL/credentials)');
    }
  } finally {
    clearTimeout(timeout);
  }
}

// Verify credentials and fetch account info
app.post('/api/login', async (req, res) => {
  try {
    const { url, username, password } = req.body || {};
    if (!url || !username || !password) {
      return res.status(400).json({ error: 'url, username and password are required' });
    }
    const base = buildBase(url);
    const target = `${base}/player_api.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}`;
    const data = await fetchJson(target);
    if (!data || !data.user_info) {
      return res.status(400).json({ error: 'Unexpected response from server' });
    }
    if (data.user_info.auth === 0 || String(data.user_info.auth) === '0') {
      return res.status(401).json({ error: 'Authentication failed - check username/password' });
    }
    return res.json({ ok: true, userInfo: data.user_info, serverInfo: data.server_info || null });
  } catch (err) {
    return res.status(502).json({ error: err.message || 'Failed to reach IPTV server' });
  }
});

const ACTIONS = {
  live: { categories: 'get_live_categories', streams: 'get_live_streams' },
  vod: { categories: 'get_vod_categories', streams: 'get_vod_streams' },
  series: { categories: 'get_series_categories', streams: 'get_series' },
};

app.get('/api/categories', async (req, res) => {
  try {
    const { url, username, password, type } = req.query;
    const actions = ACTIONS[type];
    if (!url || !username || !password || !actions) {
      return res.status(400).json({ error: 'Missing or invalid parameters' });
    }
    const base = buildBase(url);
    const target = `${base}/player_api.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}&action=${actions.categories}`;
    const data = await fetchJson(target);
    return res.json(Array.isArray(data) ? data : []);
  } catch (err) {
    return res.status(502).json({ error: err.message || 'Failed to fetch categories' });
  }
});

app.get('/api/streams', async (req, res) => {
  try {
    const { url, username, password, type, category_id } = req.query;
    const actions = ACTIONS[type];
    if (!url || !username || !password || !actions || !category_id) {
      return res.status(400).json({ error: 'Missing or invalid parameters' });
    }
    const base = buildBase(url);
    let target = `${base}/player_api.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}&action=${actions.streams}`;
    if (category_id !== 'all') {
      target += `&category_id=${encodeURIComponent(category_id)}`;
    }
    const data = await fetchJson(target);
    return res.json(Array.isArray(data) ? data : []);
  } catch (err) {
    return res.status(502).json({ error: err.message || 'Failed to fetch streams' });
  }
});

app.get('/api/vod-info', async (req, res) => {
  try {
    const { url, username, password, vod_id } = req.query;
    if (!url || !username || !password || !vod_id) {
      return res.status(400).json({ error: 'Missing or invalid parameters' });
    }
    const base = buildBase(url);
    const target = `${base}/player_api.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}&action=get_vod_info&vod_id=${encodeURIComponent(vod_id)}`;
    const data = await fetchJson(target);
    return res.json(data || {});
  } catch (err) {
    return res.status(502).json({ error: err.message || 'Failed to fetch movie info' });
  }
});

app.get('/api/series-info', async (req, res) => {
  try {
    const { url, username, password, series_id } = req.query;
    if (!url || !username || !password || !series_id) {
      return res.status(400).json({ error: 'Missing or invalid parameters' });
    }
    const base = buildBase(url);
    const target = `${base}/player_api.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}&action=get_series_info&series_id=${encodeURIComponent(series_id)}`;
    const data = await fetchJson(target);
    return res.json(data || {});
  } catch (err) {
    return res.status(502).json({ error: err.message || 'Failed to fetch series details' });
  }
});

const STREAM_PATHS = { live: 'live', vod: 'movie', series: 'series' };

app.get('/api/stream', async (req, res) => {
  try {
    const { url, username, password, stream_id, ext, type } = req.query;
    if (!url || !username || !password || !stream_id) {
      return res.status(400).json({ error: 'Missing or invalid parameters' });
    }
    const streamPath = STREAM_PATHS[type] || 'movie';
    const base = buildBase(url);
    const suffix = ext ? `.${encodeURIComponent(ext)}` : '';
    const target = `${base}/${streamPath}/${encodeURIComponent(username)}/${encodeURIComponent(password)}/${encodeURIComponent(stream_id)}${suffix}`;
    const upstream = await fetch(target, {
      headers: {
        'User-Agent': UPSTREAM_USER_AGENT,
        ...(req.headers.range ? { Range: req.headers.range } : {}),
      },
    });
    res.status(upstream.status);
    upstream.headers.forEach((value, key) => {
      if (!['content-encoding', 'transfer-encoding', 'connection'].includes(key.toLowerCase())) {
        res.setHeader(key, value);
      }
    });
    if (upstream.body) {
      const { Readable } = require('stream');
      Readable.fromWeb(upstream.body).pipe(res);
    } else {
      res.end();
    }
  } catch (err) {
    res.status(502).json({ error: err.message || 'Failed to stream movie' });
  }
});

function findVlcPath() {
  const candidates = [
    process.env.VLC_PATH,
    'C:\\Program Files\\VideoLAN\\VLC\\vlc.exe',
    'C:\\Program Files (x86)\\VideoLAN\\VLC\\vlc.exe',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return 'vlc';
}

app.post('/api/open-vlc', (req, res) => {
  const { url } = req.body || {};
  if (!url || !/^https?:\/\//i.test(url)) {
    return res.status(400).json({ error: 'Invalid stream URL' });
  }
  const vlcPath = findVlcPath();
  const child = spawn(vlcPath, [url], { detached: true, stdio: 'ignore' });
  let responded = false;

  child.once('error', () => {
    if (responded) return;
    responded = true;
    res.status(404).json({ error: 'Could not launch VLC - is it installed?' });
  });

  child.once('spawn', () => {
    if (responded) return;
    responded = true;
    child.unref();
    res.json({ ok: true });
  });
});

app.listen(PORT, () => {
  console.log(`IPTV viewer running at http://localhost:${PORT}`);
});
