/* 阳光议价房间脚本（S5-c；ES2020 语法，Chrome 109 基线）：
 * - 实时：优先统一 SSE /api/v2/events（只推 {entity,id,version,type}），收到本议价事件时重取快照；
 * - 断线/3 秒未连上自动切 5–8 秒轮询（默认 6 秒）；visibilitychange 回前台刷新；
 * - 进房间默认关摄像头仅音频；livekit-client 仅进房间动态 import()（不进首屏）；
 * - 未配置 LiveKit 或权限拒绝时降级“仅信令议价”（不加载 livekit-client）；
 * - iOS Safari 15+ 需用户手势后调用 play()（点击“开启音频”按钮触发）。
 */
(function () {
  'use strict';

  const root = document.getElementById('neg-room-root');
  if (!root) return;
  const negotiationId = root.getAttribute('data-negotiation-id') || '';
  let version = Number(root.getAttribute('data-version') || '0');
  const livekitUrl = root.getAttribute('data-livekit-url') || '';
  const livekitConfigured = root.getAttribute('data-livekit-configured') === 'true';
  const pollMs = Number(root.getAttribute('data-poll-ms') || '6000');
  const statusEl = document.getElementById('neg-conn-status');
  const audioBtn = document.getElementById('neg-audio-btn');
  const videoBtn = document.getElementById('neg-video-btn');
  const refreshBtn = document.getElementById('neg-refresh-btn');
  const snapshot = document.getElementById('neg-snapshot');

  const state = {
    sse: null,
    pollTimer: null,
    connectTimer: null,
    sseConnected: false,
    polling: false,
    room: null,
    audioEnabled: false,
    videoEnabled: false,
    joining: false,
    destroyed: false
  };

  function setStatus(text, stateName) {
    if (statusEl) {
      statusEl.textContent = text;
      statusEl.setAttribute('data-state', stateName || 'idle');
    }
  }

  function formatTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    const shifted = new Date(d.getTime() + 8 * 3600 * 1000);
    const pad = function (n) { return n < 10 ? '0' + n : String(n); };
    return shifted.getUTCFullYear() + '-' + pad(shifted.getUTCMonth() + 1) + '-' + pad(shifted.getUTCDate()) + ' ' + pad(shifted.getUTCHours()) + ':' + pad(shifted.getUTCMinutes());
  }

  function applySnapshot(item) {
    if (!item || !item.negotiation) return;
    const n = item.negotiation;
    version = n.version;
    root.setAttribute('data-version', String(version));
    if (!snapshot) return;
    const fields = {
      status: n.statusLabel,
      round: String(n.currentRoundNo) + '（' + (n.roundOpen ? '开放中' : '未开放') + '）',
      version: 'v' + n.version,
      updated: formatTime(n.updatedAt)
    };
    const keys = Object.keys(fields);
    for (let i = 0; i < keys.length; i += 1) {
      const el = snapshot.querySelector('[data-field="' + keys[i] + '"]');
      if (el) el.textContent = fields[keys[i]];
    }
  }

  function refreshSnapshot() {
    if (state.destroyed) return Promise.resolve();
    return fetch('/api/v2/negotiations/' + encodeURIComponent(negotiationId), {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    }).then(function (res) {
      if (!res.ok) return null;
      return res.json();
    }).then(function (json) {
      if (json && json.success && json.data && json.data) applySnapshot(json.data.item);
    }).catch(function () { /* 忽略瞬时失败，由轮询/SSE 重试 */ });
  }

  function stopPolling() {
    if (state.pollTimer !== null) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
    state.polling = false;
  }

  function startPolling() {
    if (state.destroyed || state.polling) return;
    state.polling = true;
    setStatus('连接中断，已切换轮询（每 ' + Math.round(pollMs / 1000) + ' 秒刷新）', 'polling');
    refreshSnapshot();
    state.pollTimer = setInterval(refreshSnapshot, pollMs);
  }

  function closeSse() {
    if (state.sse) {
      try { state.sse.close(); } catch { /* ignore */ }
      state.sse = null;
    }
    state.sseConnected = false;
    if (state.connectTimer !== null) {
      clearTimeout(state.connectTimer);
      state.connectTimer = null;
    }
  }

  function connectSse() {
    if (state.destroyed || typeof window.EventSource !== 'function') {
      startPolling();
      return;
    }
    closeSse();
    try {
      state.sse = new EventSource('/api/v2/events', { withCredentials: true });
    } catch {
      startPolling();
      return;
    }
    state.sse.addEventListener('domain', function (ev) {
      try {
        const data = JSON.parse(ev.data);
        if (data && data.entity === 'negotiation' && data.id === negotiationId) {
          refreshSnapshot();
        } else if (data && data.entity === 'negotiation_quote' && data.id) {
          refreshSnapshot();
        }
      } catch { /* ignore malformed event */ }
    });
    state.sse.onopen = function () {
      state.sseConnected = true;
      if (state.connectTimer !== null) {
        clearTimeout(state.connectTimer);
        state.connectTimer = null;
      }
      stopPolling();
      setStatus('实时连接已建立（SSE）', 'live');
    };
    state.sse.onerror = function () {
      state.sseConnected = false;
      closeSse();
      startPolling();
      if (!state.destroyed) {
        window.setTimeout(function () { if (!state.polling || state.destroyed) return; connectSse(); }, pollMs);
      }
    };
    state.connectTimer = window.setTimeout(function () {
      if (!state.sseConnected && !state.destroyed) {
        closeSse();
        startPolling();
      }
    }, 3000);
  }

  function requestToken() {
    return fetch('/api/v2/negotiations/' + encodeURIComponent(negotiationId) + '/livekit-token', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        Accept: 'application/json'
      },
      body: '{}'
    }).then(function (res) {
      return res.json().then(function (json) { return { ok: res.ok, status: res.status, json: json }; });
    });
  }

  function setAudioUi(text, disabled) {
    if (audioBtn) {
      audioBtn.textContent = text;
      audioBtn.disabled = Boolean(disabled);
    }
  }
  function setVideoUi(text, disabled) {
    if (videoBtn) {
      videoBtn.textContent = text;
      videoBtn.disabled = Boolean(disabled);
    }
  }

  function joinLiveKit() {
    if (state.joining || state.room) return;
    if (!livekitConfigured || !livekitUrl) {
      setStatus('音视频服务未配置，当前为“仅信令议价”', 'polling');
      return;
    }
    state.joining = true;
    setStatus('正在请求音视频 token…', 'idle');
    requestToken().then(function (out) {
      if (!out.ok || !out.json || !out.json.success) {
        state.joining = false;
        const msg = out.json && out.json.error && out.json.error.message ? out.json.error.message : '音视频不可用';
        setStatus('音视频不可用，降级为“仅信令议价”：' + msg, 'polling');
        return null;
      }
      const data = out.json.data;
      setStatus('正在加载音视频组件…', 'idle');
      return import('/public/js/vendor/livekit-client.bundle.js').then(function (LK) {
        const Room = LK.Room;
        const RoomEvent = LK.RoomEvent;
        const room = new Room({ adaptiveStream: true, dynacast: true });
        state.room = room;
        room.on(RoomEvent.Disconnected, function () {
          setStatus('音视频已断开（仍可通过 SSE/轮询同步议价状态）', 'polling');
        });
        return room.connect(data.url, data.token).then(function () {
          state.joining = false;
          setAudioUi('开启音频（需点击授权）', false);
          setVideoUi('开启视频（默认关闭）', false);
          setStatus('已进入音视频房间（默认仅音频，摄像头关闭）', 'live');
        });
      });
    }).catch(function () {
      state.joining = false;
      setStatus('音视频不可用，降级为“仅信令议价”', 'polling');
    });
  }

  function enableAudio() {
    if (!state.room) {
      joinLiveKit();
      return;
    }
    setAudioUi('正在开启音频…', true);
    state.room.localParticipant.setMicrophoneEnabled(true).then(function () {
      state.audioEnabled = true;
      setAudioUi('麦克风已开启', false);
    }).catch(function () {
      setAudioUi('麦克风权限被拒绝（仅信令议价）', false);
    });
  }

  function toggleVideo() {
    if (!state.room) return;
    const next = !state.videoEnabled;
    state.room.localParticipant.setCameraEnabled(next).then(function () {
      state.videoEnabled = next;
      setVideoUi(next ? '关闭视频' : '开启视频（默认关闭）', false);
    }).catch(function () {
      setVideoUi('摄像头权限被拒绝', false);
    });
  }

  if (audioBtn) audioBtn.addEventListener('click', enableAudio);
  if (videoBtn) videoBtn.addEventListener('click', toggleVideo);
  if (refreshBtn) refreshBtn.addEventListener('click', function () { refreshSnapshot(); });

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') {
      refreshSnapshot();
      if (!state.sseConnected && !state.polling) connectSse();
    }
  });

  window.addEventListener('beforeunload', function () {
    state.destroyed = true;
    stopPolling();
    closeSse();
    if (state.room) {
      try { state.room.disconnect(); } catch { /* ignore */ }
    }
  });

  setStatus('正在连接实时通道…', 'idle');
  refreshSnapshot();
  connectSse();
  if (livekitConfigured) {
    setAudioUi('开启音频并进入音视频', false);
    if (audioBtn) {
      audioBtn.onclick = function () {
        if (!state.room) {
          joinLiveKit();
        } else {
          enableAudio();
        }
      };
    }
  } else {
    setStatus('音视频服务未配置，当前为“仅信令议价”（SSE/轮询同步）', 'polling');
  }
})();
