if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

const state = {
  token: localStorage.getItem('bbb_token') || null,
  user: null,
  socket: null,
  room: null, // { cls, isHost, stage, wbBg, strokes, files }
  // ابزار تخته
  tool: 'pen',
  color: '#1e293b',
  size: 5,
  isDrawing: false,
  currentStroke: null,
  snapshotImage: null,
  // رندر PDF
  pdfDoc: null,
  pdfTotalPages: 1,
  docTotalPages: 1,
  // رسانه WebRTC
  localAudioStream: null,
  localVideoStream: null,
  micOn: false,
  camOn: false,
  peers: new Map(), // peerSocketId -> { pc, polite, makingOffer, ignoreOffer }
  // ضبط کلاس
  mediaRecorder: null,
  recordedChunks: [],
  recordInterval: null,
  recordSeconds: 0
};

// ------------------ توابع کمکی و API ------------------
const $ = (id) => document.getElementById(id);

function toast(msg, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  $('toast-container').appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

async function api(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (state.token) headers['x-auth-token'] = state.token;
  if (!(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(url, { ...options, headers });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'خطا در ارتباط با سرور');
  return data;
}

function showView(viewId) {
  ['auth-view', 'dashboard-view', 'admin-view', 'classroom-view'].forEach(id => {
    $(id).classList.toggle('hidden', id !== viewId);
  });
}

// ------------------ احراز هویت و تب‌ها ------------------
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const card = btn.closest('.auth-card');
    card.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    card.querySelectorAll('.auth-form').forEach(f => f.classList.remove('active'));
    btn.classList.add('active');
    $(btn.dataset.target).classList.add('active');
  });
});

async function handleAuthSubmit(formId, url, role) {
  $(formId).addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const payload = Object.fromEntries(fd.entries());
    payload.role = role;
    try {
      const data = await api(url, { method: 'POST', body: JSON.stringify(payload) });
      state.token = data.token;
      state.user = data.user;
      localStorage.setItem('bbb_token', data.token);
      toast(`خوش آمدید ${data.user.name}`, 'success');
      enterDashboard();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

handleAuthSubmit('student-login', '/api/auth/login', 'student');
handleAuthSubmit('student-register', '/api/auth/register', 'student');
handleAuthSubmit('teacher-login', '/api/auth/login', 'teacher');
handleAuthSubmit('teacher-register', '/api/auth/register', 'teacher');

$('open-admin-login-btn').onclick = () => $('admin-login-modal').classList.remove('hidden');
$('close-admin-login').onclick = () => $('admin-login-modal').classList.add('hidden');

$('admin-login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const data = await api('/api/auth/admin-login', {
      method: 'POST',
      body: JSON.stringify({ password: $('admin-pass-input').value })
    });
    state.token = data.token;
    state.user = data.user;
    localStorage.setItem('bbb_token', data.token);
    $('admin-login-modal').classList.add('hidden');
    $('admin-pass-input').value = '';
    enterAdminPanel();
  } catch (err) {
    toast(err.message, 'error');
  }
});

function logout() {
  localStorage.removeItem('bbb_token');
  state.token = null;
  state.user = null;
  if (state.socket) {
    state.socket.disconnect();
    state.socket = null;
  }
  showView('auth-view');
}

$('logout-btn').onclick = logout;
$('admin-logout-btn').onclick = logout;

// ------------------ داشبورد معلم و دانش‌آموز ------------------
async function enterDashboard() {
  if (state.user.role === 'admin') return enterAdminPanel();
  showView('dashboard-view');
  $('dash-user-badge').textContent = `${state.user.name} (${state.user.role === 'teacher' ? 'معلم' : 'دانش‌آموز'})`;
  $('student-dash').classList.toggle('hidden', state.user.role !== 'student');
  $('teacher-dash').classList.toggle('hidden', state.user.role !== 'teacher');
  if (state.user.role === 'teacher') loadTeacherClasses();
}

async function loadTeacherClasses() {
  try {
    const { classes } = await api('/api/classes/my');
    const container = $('teacher-classes-list');
    container.innerHTML = classes.length ? '' : '<p class="hint-text">هنوز کلاسی نساخته‌اید.</p>';
    classes.forEach(cls => {
      const card = document.createElement('div');
      card.className = 'class-card';
      card.innerHTML = `
        <strong>${cls.title}</strong>
        <div class="class-code-badge">${cls.code}</div>
        <small class="hint-text">این کد ۷ رقمی را به دانش‌آموزان بدهید.</small>
        <div class="class-card-actions">
          <button class="btn btn-teacher btn-sm enter-btn">ورود به کلاس</button>
          <button class="btn btn-ghost btn-sm copy-btn">کپی کد</button>
          <button class="btn btn-danger btn-sm del-btn">حذف</button>
        </div>
      `;
      card.querySelector('.enter-btn').onclick = () => joinClassroom(cls.code);
      card.querySelector('.copy-btn').onclick = () => {
        navigator.clipboard.writeText(cls.code);
        toast('کد ۷ رقمی کپی شد.', 'success');
      };
      card.querySelector('.del-btn').onclick = async () => {
        if (!confirm('کلاس حذف شود؟')) return;
        await api(`/api/classes/${cls.code}`, { method: 'DELETE' });
        loadTeacherClasses();
      };
      container.appendChild(card);
    });
  } catch (err) {
    toast(err.message, 'error');
  }
}

$('create-class-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const { cls } = await api('/api/classes', {
      method: 'POST',
      body: JSON.stringify({ title: $('new-class-title').value })
    });
    $('new-class-title').value = '';
    toast(`کلاس ساخته شد! کد ۷ رقمی: ${cls.code}`, 'success');
    loadTeacherClasses();
  } catch (err) {
    toast(err.message, 'error');
  }
});

$('student-join-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = $('join-code-input').value.trim();
  try {
    await api('/api/classes/join', { method: 'POST', body: JSON.stringify({ code }) });
    joinClassroom(code);
  } catch (err) {
    toast(err.message, 'error');
  }
});

// ------------------ پنل مدیر کل ------------------
async function enterAdminPanel() {
  showView('admin-view');
  await loadAdminOverview();
}

async function loadAdminOverview() {
  try {
    const data = await api('/api/admin/overview');
    $('admin-invite-input').value = data.settings.teacherInviteCode;
    $('admin-users-count').textContent = data.users.length;
    $('admin-classes-count').textContent = data.classes.length;

    const uBody = $('admin-users-tbody');
    uBody.innerHTML = '';
    data.users.forEach(u => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${u.name}</td>
        <td>${u.username}</td>
        <td>${u.role === 'teacher' ? '👨‍🏫 معلم' : '🎓 دانش‌آموز'}</td>
        <td>${u.banned ? '<span style="color:#f87171">مسدود</span>' : '<span style="color:#4ade80">فعال</span>'}</td>
        <td style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="mini-btn toggle-ban">${u.banned ? 'رفع مسدودیت' : 'مسدود کردن'}</button>
          <button class="mini-btn reset-pass">تغییر رمز</button>
          <button class="mini-btn danger del-user">حذف</button>
        </td>
      `;
      tr.querySelector('.toggle-ban').onclick = async () => {
        await api(`/api/admin/users/${u.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ banned: !u.banned })
        });
        loadAdminOverview();
      };
      tr.querySelector('.reset-pass').onclick = async () => {
        const np = prompt('رمز عبور جدید را وارد کنید (حداقل ۴ کاراکتر):');
        if (!np || np.length < 4) return;
        await api(`/api/admin/users/${u.id}`, { method: 'PATCH', body: JSON.stringify({ password: np }) });
        toast('رمز تغییر یافت.', 'success');
      };
      tr.querySelector('.del-user').onclick = async () => {
        if (!confirm(`حذف کاربر ${u.name}؟`)) return;
        await api(`/api/admin/users/${u.id}`, { method: 'DELETE' });
        loadAdminOverview();
      };
      uBody.appendChild(tr);
    });

    const cBody = $('admin-classes-tbody');
    cBody.innerHTML = '';
    data.classes.forEach(c => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${c.title}</td>
        <td><strong>${c.code}</strong></td>
        <td>${c.teacherName}</td>
        <td>${c.onlineCount} نفر</td>
        <td>${c.bannedUserIds.length} نفر</td>
        <td>${c.active ? '<span style="color:#4ade80">فعال</span>' : '<span style="color:#f87171">غیرفعال</span>'}</td>
        <td style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="mini-btn success inspect-cls">ورود به کلاس</button>
          <button class="mini-btn toggle-cls">${c.active ? 'غیرفعال' : 'فعال‌سازی'}</button>
          <button class="mini-btn clear-bans">بخشش بن‌ها</button>
          <button class="mini-btn danger del-cls">حذف</button>
        </td>
      `;
      tr.querySelector('.inspect-cls').onclick = () => joinClassroom(c.code);
      tr.querySelector('.toggle-cls').onclick = async () => {
        await api(`/api/admin/classes/${c.code}`, {
          method: 'PATCH',
          body: JSON.stringify({ active: !c.active })
        });
        loadAdminOverview();
      };
      tr.querySelector('.clear-bans').onclick = async () => {
        await api(`/api/admin/classes/${c.code}`, {
          method: 'PATCH',
          body: JSON.stringify({ clearAllBans: true })
        });
        toast('تمام بن‌های این کلاس پاک شد.', 'success');
        loadAdminOverview();
      };
      tr.querySelector('.del-cls').onclick = async () => {
        if (!confirm('کلاس حذف شود؟')) return;
        await api(`/api/classes/${c.code}`, { method: 'DELETE' });
        loadAdminOverview();
      };
      cBody.appendChild(tr);
    });
  } catch (err) {
    toast(err.message, 'error');
  }
}

$('admin-refresh-btn').onclick = loadAdminOverview;

$('admin-invite-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/admin/settings', {
      method: 'POST',
      body: JSON.stringify({ teacherInviteCode: $('admin-invite-input').value })
    });
    toast('کد دعوت معلم ذخیره شد.', 'success');
  } catch (err) {
    toast(err.message, 'error');
  }
});

$('admin-create-user-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = Object.fromEntries(new FormData(e.target).entries());
  try {
    await api('/api/admin/users', { method: 'POST', body: JSON.stringify(payload) });
    e.target.reset();
    toast('کاربر با موفقیت ساخته شد.', 'success');
    loadAdminOverview();
  } catch (err) {
    toast(err.message, 'error');
  }
});

// ------------------ ورود به کلاس و Socket.io ------------------
function joinClassroom(code) {
  showView('classroom-view');
  if (state.socket) state.socket.disconnect();

  const socket = io({ auth: { token: state.token } });
  state.socket = socket;

  socket.on('connect', () => {
    socket.emit('room:join', { code });
  });

  socket.on('room:kicked', ({ reason }) => {
    toast(reason, 'error');
    leaveClassroomCleanup();
    enterDashboard();
  });

  socket.on('room:state', (payload) => {
    state.room = {
      cls: payload.cls,
      isHost: payload.isHost,
      stage: payload.stage,
      wbBg: payload.wbBg,
      strokes: payload.strokes || {},
      files: payload.cls.files || []
    };

    $('room-title').textContent = payload.cls.title;
    $('room-code-chip').textContent = `کد ۷ رقمی: ${payload.cls.code}`;

    // نمایش کنترل‌های معلم یا دانش‌آموز
    $('teacher-dock-buttons').classList.toggle('hidden', !payload.isHost);
    $('student-dock-buttons').classList.toggle('hidden', payload.isHost);
    $('wb-toolbar').classList.toggle('hidden', !payload.isHost);
    $('btn-toggle-chat-all').classList.toggle('hidden', !payload.isHost);
    $('btn-record-class').classList.toggle('hidden', !payload.isHost);
    $('annotation-canvas').style.cursor = payload.isHost ? 'crosshair' : 'default';

    $('chat-messages').innerHTML = '';
    payload.chat.forEach(appendChatMessage);
    applyWbBackground(payload.wbBg);
    renderUploadedFilesList();
    applyStage(payload.stage);
  });

  socket.on('room:participants', (data) => {
    if (!state.room) return;
    state.room.cls.chatLockedAll = data.chatLockedAll;
    state.room.cls.mutedChatUserIds = data.mutedChatUserIds;
    state.room.cls.micAllowedUserIds = data.micAllowedUserIds;
    renderParticipants(data.participants);
    updateChatInputPermissions();
    updateStudentMicButton(data.participants);
    syncWebRTCPeers(data.participants);
  });

  socket.on('room:force-mute-mic', () => {
    toast('معلم دسترسی میکروفون شما را بست.', 'error');
    if (state.micOn) toggleStudentMic(false);
  });

  socket.on('room:chat', appendChatMessage);

  socket.on('room:file-added', ({ file, stage }) => {
    if (!state.room) return;
    state.room.files.push(file);
    state.room.stage = stage;
    renderUploadedFilesList();
    applyStage(stage);
    toast(`فایل جدید اضافه شد: ${file.name}`, 'info');
  });

  socket.on('room:stage-change', (stage) => {
    if (!state.room) return;
    state.room.stage = stage;
    applyStage(stage);
  });

  socket.on('wb:stroke', ({ contextKey, stroke }) => {
    if (!state.room) return;
    if (!state.room.strokes[contextKey]) state.room.strokes[contextKey] = [];
    state.room.strokes[contextKey].push(stroke);
    if (contextKey === getActiveContextKey()) {
      redrawAnnotationCanvas();
    }
  });

  socket.on('wb:sync-context', ({ contextKey, strokes }) => {
    if (!state.room) return;
    state.room.strokes[contextKey] = strokes;
    if (contextKey === getActiveContextKey()) {
      redrawAnnotationCanvas();
    }
  });

  socket.on('wb:bg', ({ bgType }) => {
    if (!state.room) return;
    state.room.wbBg = bgType;
    applyWbBackground(bgType);
  });

  socket.on('wb:laser', ({ x, y, active }) => {
    const dot = $('laser-dot');
    if (!active) return dot.classList.add('hidden');
    dot.classList.remove('hidden');
    dot.style.left = `${x * 100}%`;
    dot.style.top = `${y * 100}%`;
  });

  socket.on('webrtc:signal', handleWebRTCSignal);
  socket.on('webrtc:peer-left', ({ socketId }) => closePeer(socketId));
}

function leaveClassroomCleanup() {
  stopRecordingIfActive();
  if (state.localAudioStream) {
    state.localAudioStream.getTracks().forEach(t => t.stop());
    state.localAudioStream = null;
  }
  if (state.localVideoStream) {
    state.localVideoStream.getTracks().forEach(t => t.stop());
    state.localVideoStream = null;
  }
  state.micOn = false;
  state.camOn = false;
  for (const sid of state.peers.keys()) closePeer(sid);
  $('video-dock').innerHTML = '';
  $('audio-container').innerHTML = '';
  if (state.socket) {
    state.socket.emit('room:leave');
    state.socket.disconnect();
    state.socket = null;
  }
  state.room = null;
}

$('btn-leave-room').onclick = () => {
  leaveClassroomCleanup();
  enterDashboard();
};

// ------------------ لیست اعضا، دست گرفتن، اجازه میکروفون، بن ------------------
function renderParticipants(list) {
  $('participants-count').textContent = list.length;
  const container = $('participants-list');
  container.innerHTML = '';

  // مرتب‌سازی: معلم بالا، سپس دست‌های بالا، سپس بقیه
  const sorted = [...list].sort((a, b) => {
    if (a.role === 'teacher' && b.role !== 'teacher') return -1;
    if (b.role === 'teacher' && a.role !== 'teacher') return 1;
    if (a.handRaised !== b.handRaised) return a.handRaised ? -1 : 1;
    return 0;
  });

  sorted.forEach(p => {
    const row = document.createElement('div');
    row.className = `user-row ${p.handRaised ? 'hand-up' : ''}`;
    const icons = [
      p.role === 'teacher' ? '👑' : '🎓',
      p.handRaised ? '✋' : '',
      p.micOn ? '🎙️' : (p.micAllowed ? '🎤' : '🔇'),
      p.camOn ? '📷' : ''
    ].filter(Boolean).join(' ');

    row.innerHTML = `
      <div class="user-row-top">
        <span>${icons} <strong>${p.name}</strong></span>
        <span style="font-size:11px;color:#94a3b8">${p.role === 'teacher' ? 'معلم' : 'دانش‌آموز'}</span>
      </div>
    `;

    if (state.room.isHost && p.role !== 'teacher') {
      const actions = document.createElement('div');
      actions.className = 'user-row-actions';
      actions.innerHTML = `
        <button class="mini-btn ${p.micAllowed ? 'success' : ''} btn-mic-perm">
          ${p.micAllowed ? '🎙️ قطع میکروفون' : '🔓 اجازه میکروفون'}
        </button>
        <button class="mini-btn btn-chat-perm">
          ${p.chatMuted ? '💬 باز کردن چت' : '🤐 بستن چت'}
        </button>
        <button class="mini-btn danger btn-ban">🚫 بن</button>
      `;
      actions.querySelector('.btn-mic-perm').onclick = () => {
        state.socket.emit('room:toggle-mic-permission', {
          targetUserId: p.userId,
          allowed: !p.micAllowed
        });
      };
      actions.querySelector('.btn-chat-perm').onclick = () => {
        state.socket.emit('room:toggle-chat-user', {
          targetUserId: p.userId,
          muted: !p.chatMuted
        });
      };
      actions.querySelector('.btn-ban').onclick = () => {
        if (confirm(`${p.name} از کلاس بن شود؟`)) {
          state.socket.emit('room:ban-user', { targetUserId: p.userId });
        }
      };
      row.appendChild(actions);
    }
    container.appendChild(row);
  });
}

// ------------------ چت عمومی ------------------
function appendChatMessage(msg) {
  const box = $('chat-messages');
  const div = document.createElement('div');
  div.className = `chat-msg ${msg.role === 'teacher' ? 'teacher-msg' : ''}`;
  div.innerHTML = `
    <div class="chat-msg-meta">
      <strong>${msg.role === 'teacher' ? '👑 ' : ''}${msg.name}</strong>
      <span>${msg.time}</span>
    </div>
    <div></div>
  `;
  div.lastElementChild.textContent = msg.text;
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

function updateChatInputPermissions() {
  if (!state.room) return;
  const { isHost, cls } = state.room;
  $('btn-toggle-chat-all').textContent = cls.chatLockedAll ? '🔒 بسته برای همه' : '🔓 باز برای همه';
  const blocked = !isHost && (cls.chatLockedAll || cls.mutedChatUserIds.includes(state.user.id));
  $('chat-input').disabled = blocked;
  $('chat-input').placeholder = blocked
    ? 'چت توسط معلم برای شما بسته شده است'
    : 'پیام خود را بنویسید...';
}

$('btn-toggle-chat-all').onclick = () => {
  if (!state.room?.isHost) return;
  state.socket.emit('room:toggle-chat-all', { locked: !state.room.cls.chatLockedAll });
};

$('chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const txt = $('chat-input').value.trim();
  if (!txt) return;
  state.socket.emit('room:chat', { text: txt });
  $('chat-input').value = '';
});

// ------------------ تخته سفید و حاشیه‌نویسی روی فایل ------------------
const canvas = $('annotation-canvas');
const ctx = canvas.getContext('2d');

function getActiveContextKey() {
  const s = state.room?.stage;
  if (!s) return 'wb-1';
  return s.mode === 'whiteboard' ? `wb-${s.wbPage}` : `doc-${s.fileId}-p-${s.filePage}`;
}

function applyWbBackground(bgType) {
  const box = $('presentation-box');
  box.classList.remove('bg-plain', 'bg-grid', 'bg-lined');
  box.classList.add(`bg-${bgType || 'plain'}`);
  $('wb-bg-select').value = bgType || 'plain';
}

$('wb-bg-select').onchange = (e) => {
  if (!state.room?.isHost) return;
  state.socket.emit('wb:bg', { bgType: e.target.value });
};

document.querySelectorAll('.tool-btn[data-tool]').forEach(btn => {
  btn.onclick = () => {
    document.querySelectorAll('.tool-btn[data-tool]').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.tool = btn.dataset.tool;
  };
});
$('wb-color').onchange = (e) => (state.color = e.target.value);
$('wb-size').onchange = (e) => (state.size = Number(e.target.value));

$('wb-undo').onclick = () => state.socket?.emit('wb:undo', { contextKey: getActiveContextKey() });
$('wb-redo').onclick = () => state.socket?.emit('wb:redo', { contextKey: getActiveContextKey() });
$('wb-clear').onclick = () => {
  if (confirm('تمام نوشته‌های این صفحه پاک شود؟')) {
    state.socket?.emit('wb:clear', { contextKey: getActiveContextKey() });
  }
};

function getNormalizedCoords(e) {
  const rect = canvas.getBoundingClientRect();
  const clientX = e.touches ? e.touches[0].clientX : e.clientX;
  const clientY = e.touches ? e.touches[0].clientY : e.clientY;
  return {
    x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
    y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height))
  };
}

function drawStrokeOnCtx(c, stroke) {
  const w = canvas.width;
  const h = canvas.height;
  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';

  if (stroke.tool === 'eraser') {
    c.globalCompositeOperation = 'destination-out';
    c.strokeStyle = 'rgba(0,0,0,1)';
    c.lineWidth = stroke.size * 2.8;
  } else if (stroke.tool === 'highlighter') {
    c.globalAlpha = 0.35;
    c.strokeStyle = stroke.color;
    c.lineWidth = stroke.size * 3.5;
  } else {
    c.strokeStyle = stroke.color;
    c.fillStyle = stroke.color;
    c.lineWidth = stroke.size * 1.4;
  }

  if (stroke.tool === 'text') {
    c.font = `bold ${Math.max(20, stroke.size * 4)}px Vazirmatn, sans-serif`;
    c.fillText(stroke.text, stroke.x * w, stroke.y * h);
    c.restore();
    return;
  }

  if (['pen', 'highlighter', 'eraser'].includes(stroke.tool)) {
    const pts = stroke.points;
    if (!pts?.length) { c.restore(); return; }
    c.beginPath();
    c.moveTo(pts[0].x * w, pts[0].y * h);
    for (let i = 1; i < pts.length; i++) {
      c.lineTo(pts[i].x * w, pts[i].y * h);
    }
    if (pts.length === 1) c.lineTo(pts[0].x * w + 0.1, pts[0].y * h + 0.1);
    c.stroke();
    c.restore();
    return;
  }

  const x1 = stroke.x1 * w, y1 = stroke.y1 * h;
  const x2 = stroke.x2 * w, y2 = stroke.y2 * h;
  c.beginPath();

  if (stroke.tool === 'line') {
    c.moveTo(x1, y1);
    c.lineTo(x2, y2);
  } else if (stroke.tool === 'arrow') {
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const headLen = 22;
    c.moveTo(x1, y1);
    c.lineTo(x2, y2);
    c.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
    c.moveTo(x2, y2);
    c.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
  } else if (stroke.tool === 'rect') {
    c.rect(x1, y1, x2 - x1, y2 - y1);
  } else if (stroke.tool === 'circle') {
    const rx = Math.abs(x2 - x1) / 2;
    const ry = Math.abs(y2 - y1) / 2;
    c.ellipse((x1 + x2) / 2, (y1 + y2) / 2, rx, ry, 0, 0, Math.PI * 2);
  } else if (stroke.tool === 'triangle') {
    c.moveTo((x1 + x2) / 2, y1);
    c.lineTo(x2, y2);
    c.lineTo(x1, y2);
    c.closePath();
  }
  c.stroke();
  c.restore();
}

function redrawAnnotationCanvas() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const key = getActiveContextKey();
  const list = state.room?.strokes[key] || [];
  list.forEach(s => drawStrokeOnCtx(ctx, s));
}

// رویدادهای موس و لمس برای نقاشی معلم
function startDraw(e) {
  if (!state.room?.isHost) return;
  const pos = getNormalizedCoords(e);

  if (state.tool === 'laser') {
    state.isDrawing = true;
    emitLaser(pos.x, pos.y, true);
    return;
  }

  if (state.tool === 'text') {
    openCanvasTextInput(pos.x, pos.y);
    return;
  }

  state.isDrawing = true;
  if (['pen', 'highlighter', 'eraser'].includes(state.tool)) {
    state.currentStroke = {
      tool: state.tool,
      color: state.color,
      size: state.size,
      points: [pos]
    };
  } else {
    state.snapshotImage = ctx.getImageData(0, 0, canvas.width, canvas.height);
    state.currentStroke = {
      tool: state.tool,
      color: state.color,
      size: state.size,
      x1: pos.x, y1: pos.y, x2: pos.x, y2: pos.y
    };
  }
}

function moveDraw(e) {
  if (!state.room?.isHost || !state.isDrawing) return;
  const pos = getNormalizedCoords(e);

  if (state.tool === 'laser') {
    emitLaser(pos.x, pos.y, true);
    return;
  }

  if (['pen', 'highlighter', 'eraser'].includes(state.tool)) {
    state.currentStroke.points.push(pos);
    redrawAnnotationCanvas();
    drawStrokeOnCtx(ctx, state.currentStroke);
  } else {
    state.currentStroke.x2 = pos.x;
    state.currentStroke.y2 = pos.y;
    ctx.putImageData(state.snapshotImage, 0, 0);
    drawStrokeOnCtx(ctx, state.currentStroke);
  }
}

function endDraw() {
  if (!state.room?.isHost || !state.isDrawing) return;
  state.isDrawing = false;

  if (state.tool === 'laser') {
    emitLaser(0, 0, false);
    return;
  }

  if (state.currentStroke) {
    const contextKey = getActiveContextKey();
    if (!state.room.strokes[contextKey]) state.room.strokes[contextKey] = [];
    state.room.strokes[contextKey].push(state.currentStroke);
    state.socket.emit('wb:stroke', { contextKey, stroke: state.currentStroke });
    state.currentStroke = null;
  }
}

function emitLaser(x, y, active) {
  const dot = $('laser-dot');
  if (!active) dot.classList.add('hidden');
  else {
    dot.classList.remove('hidden');
    dot.style.left = `${x * 100}%`;
    dot.style.top = `${y * 100}%`;
  }
  state.socket?.emit('wb:laser', { x, y, active });
}

function openCanvasTextInput(nx, ny) {
  const inp = $('canvas-text-input');
  inp.classList.remove('hidden');
  inp.style.left = `${Math.min(75, nx * 100)}%`;
  inp.style.top = `${Math.min(85, ny * 100)}%`;
  inp.value = '';
  inp.focus();

  inp.onkeydown = (ev) => {
    if (ev.key === 'Enter' && inp.value.trim()) {
      const stroke = {
        tool: 'text',
        color: state.color,
        size: state.size,
        x: nx,
        y: ny,
        text: inp.value.trim()
      };
      const contextKey = getActiveContextKey();
      if (!state.room.strokes[contextKey]) state.room.strokes[contextKey] = [];
      state.room.strokes[contextKey].push(stroke);
      drawStrokeOnCtx(ctx, stroke);
      state.socket.emit('wb:stroke', { contextKey, stroke });
      inp.classList.add('hidden');
    } else if (ev.key === 'Escape') {
      inp.classList.add('hidden');
    }
  };
}

canvas.addEventListener('mousedown', startDraw);
canvas.addEventListener('mousemove', moveDraw);
window.addEventListener('mouseup', endDraw);
canvas.addEventListener('touchstart', (e) => { e.preventDefault(); startDraw(e); }, { passive: false });
canvas.addEventListener('touchmove', (e) => { e.preventDefault(); moveDraw(e); }, { passive: false });
window.addEventListener('touchend', endDraw);

// ------------------ دکمه تخته سفید و آپلود فایل ------------------
$('btn-whiteboard').onclick = () => {
  if (!state.room?.isHost) return;
  $('btn-whiteboard').classList.add('active');
  $('btn-upload-file').classList.remove('active');
  state.socket.emit('room:stage-change', { mode: 'whiteboard' });
};

$('btn-upload-file').onclick = () => {
  if (!state.room?.isHost) return;
  $('files-modal').classList.remove('hidden');
};
$('close-files-modal').onclick = () => $('files-modal').classList.add('hidden');

$('file-upload-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fileInput = $('class-file-input');
  if (!fileInput.files[0]) return;
  const fd = new FormData();
  fd.append('file', fileInput.files[0]);
  $('upload-status').textContent = 'در حال آپلود و پردازش فایل...';
  try {
    await api(`/api/classes/${state.room.cls.code}/upload`, { method: 'POST', body: fd });
    $('upload-status').textContent = 'فایل با موفقیت آپلود و روی تخته نمایش داده شد!';
    fileInput.value = '';
    $('files-modal').classList.add('hidden');
  } catch (err) {
    $('upload-status').textContent = '';
    toast(err.message, 'error');
  }
});

function renderUploadedFilesList() {
  const list = $('uploaded-files-list');
  list.innerHTML = '';
  const files = state.room?.files || [];
  if (!files.length) {
    list.innerHTML = '<p class="hint-text">هنوز فایلی آپلود نشده است.</p>';
    return;
  }
  files.forEach(f => {
    const item = document.createElement('div');
    item.className = 'uploaded-file-item';
    item.innerHTML = `
      <span>📄 ${f.name}</span>
      <button class="mini-btn success">نمایش و نقاشی روی فایل</button>
    `;
    item.querySelector('button').onclick = () => {
      state.socket.emit('room:stage-change', { mode: 'file', fileId: f.id, filePage: 1 });
      $('files-modal').classList.add('hidden');
    };
    list.appendChild(item);
  });
}

async function applyStage(stage) {
  const viewer = $('file-viewer-layer');
  const pdfCanvas = $('pdf-render-canvas');
  const imgView = $('image-render-view');
  const docHtml = $('doc-html-container');
  const fallback = $('doc-fallback-card');

  pdfCanvas.classList.add('hidden');
  imgView.classList.add('hidden');
  docHtml.classList.add('hidden');
  fallback.classList.add('hidden');

  if (stage.mode === 'whiteboard') {
    viewer.classList.add('hidden');
    $('stage-indicator').textContent = `تخته سفید - صفحه ${stage.wbPage}`;
    $('page-controls').classList.toggle('hidden', !state.room.isHost);
    $('page-number-label').textContent = `صفحه ${stage.wbPage}`;
    $('btn-whiteboard').classList.add('active');
    $('btn-upload-file').classList.remove('active');
    redrawAnnotationCanvas();
    return;
  }

  // حالت نمایش فایل آپلودشده
  const file = state.room.files.find(f => f.id === stage.fileId);
  if (!file) return;

  viewer.classList.remove('hidden');
  $('btn-whiteboard').classList.remove('active');
  $('btn-upload-file').classList.add('active');
  $('stage-indicator').textContent = `فایل: ${file.name} (صفحه ${stage.filePage}) — ابزارهای تخته فعال است`;

  const ext = file.ext;
  if (ext === '.pdf') {
    pdfCanvas.classList.remove('hidden');
    $('page-controls').classList.toggle('hidden', !state.room.isHost);
    await renderPdfPage(file.url, stage.filePage);
  } else if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) {
    imgView.classList.remove('hidden');
    imgView.src = file.url;
    $('page-controls').classList.add('hidden');
  } else if (ext === '.docx') {
    docHtml.classList.remove('hidden');
    $('page-controls').classList.toggle('hidden', !state.room.isHost);
    await renderDocxFile(file.url, stage.filePage);
  } else {
    fallback.classList.remove('hidden');
    $('page-controls').classList.add('hidden');
    $('doc-fallback-name').textContent = file.name;
    $('doc-fallback-text').textContent = file.previewText || 'پیش‌نمایش متنی در دسترس نیست.';
    $('doc-download-link').href = file.url;
  }

  redrawAnnotationCanvas();
}

let loadedPdfUrl = null;
async function renderPdfPage(url, pageNum) {
  try {
    if (loadedPdfUrl !== url) {
      state.pdfDoc = await pdfjsLib.getDocument(url).promise;
      loadedPdfUrl = url;
      state.pdfTotalPages = state.pdfDoc.numPages;
    }
    const safePage = Math.max(1, Math.min(pageNum, state.pdfTotalPages));
    $('page-number-label').textContent = `${safePage} / ${state.pdfTotalPages}`;
    const page = await state.pdfDoc.getPage(safePage);
    const viewport = page.getViewport({ scale: 1.7 });
    const c = $('pdf-render-canvas');
    c.width = viewport.width;
    c.height = viewport.height;
    await page.render({ canvasContext: c.getContext('2d'), viewport }).promise;
  } catch (err) {
    toast('خطا در نمایش PDF', 'error');
  }
}

let loadedDocxUrl = null;
async function renderDocxFile(url, pageNum) {
  const inner = $('doc-html-inner');
  const container = $('doc-html-container');
  if (loadedDocxUrl !== url) {
    const res = await fetch(url);
    const buf = await res.arrayBuffer();
    const result = await mammoth.convertToHtml({ arrayBuffer: buf });
    inner.innerHTML = result.value || '<p>فایل خالی است.</p>';
    loadedDocxUrl = url;
  }
  const viewH = container.clientHeight - 48 || 400;
  state.docTotalPages = Math.max(1, Math.ceil(inner.scrollHeight / viewH));
  const safePage = Math.max(1, Math.min(pageNum, state.docTotalPages));
  inner.style.transform = `translateY(-${(safePage - 1) * viewH}px)`;
  $('page-number-label').textContent = `${safePage} / ${state.docTotalPages}`;
}

$('btn-prev-page').onclick = () => {
  if (!state.room?.isHost) return;
  const s = state.room.stage;
  if (s.mode === 'whiteboard' && s.wbPage > 1) {
    state.socket.emit('room:stage-change', { wbPage: s.wbPage - 1 });
  } else if (s.mode === 'file' && s.filePage > 1) {
    state.socket.emit('room:stage-change', { filePage: s.filePage - 1 });
  }
};

$('btn-next-page').onclick = () => {
  if (!state.room?.isHost) return;
  const s = state.room.stage;
  if (s.mode === 'whiteboard') {
    state.socket.emit('room:stage-change', { wbPage: s.wbPage + 1 });
  } else if (s.mode === 'file') {
    const maxP = s.fileId && state.room.files.find(f => f.id === s.fileId)?.ext === '.pdf'
      ? state.pdfTotalPages
      : state.docTotalPages;
    if (s.filePage < maxP) {
      state.socket.emit('room:stage-change', { filePage: s.filePage + 1 });
    }
  }
};

// ------------------ میکروفون، دوربین و دست گرفتن (WebRTC) ------------------
let handRaised = false;
$('btn-raise-hand').onclick = () => {
  handRaised = !handRaised;
  $('btn-raise-hand').classList.toggle('active', handRaised);
  $('btn-raise-hand').querySelector('span:last-child').textContent = handRaised ? 'پایین آوردن دست' : 'بالا بردن دست';
  state.socket.emit('room:raise-hand', { raised: handRaised });
};

function updateStudentMicButton(participants) {
  if (state.room?.isHost) return;
  const me = participants.find(p => p.userId === state.user.id);
  const allowed = !!me?.micAllowed;
  const btn = $('btn-student-mic');
  btn.disabled = !allowed;
  btn.classList.toggle('locked', !allowed);
  if (!allowed) {
    btn.classList.remove('active-green');
    btn.innerHTML = `<span class="dock-icon">🔒</span><span>میکروفون (قفل)</span>`;
  } else {
    btn.innerHTML = `<span class="dock-icon">🎙️</span><span>${state.micOn ? 'قطع میکروفون' : 'باز کردن میکروفون'}</span>`;
    btn.classList.toggle('active-green', state.micOn);
  }
}

async function toggleMic(forceState = null) {
  const next = forceState !== null ? forceState : !state.micOn;
  try {
    if (next) {
      if (!state.localAudioStream) {
        state.localAudioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      state.localAudioStream.getAudioTracks().forEach(t => (t.enabled = true));
      state.micOn = true;
    } else {
      if (state.localAudioStream) {
        state.localAudioStream.getAudioTracks().forEach(t => (t.enabled = false));
      }
      state.micOn = false;
    }
    if (state.room?.isHost) {
      $('btn-teacher-mic').classList.toggle('active-green', state.micOn);
    } else {
      $('btn-student-mic').classList.toggle('active-green', state.micOn);
    }
    await updatePeerTracks();
    state.socket.emit('media:status', { micOn: state.micOn, camOn: state.camOn });
  } catch (err) {
    toast('دسترسی به میکروفون داده نشد.', 'error');
  }
}

function toggleStudentMic(forceState) {
  return toggleMic(forceState);
}

$('btn-teacher-mic').onclick = () => toggleMic();
$('btn-student-mic').onclick = () => toggleMic();

$('btn-teacher-cam').onclick = async () => {
  if (!state.room?.isHost) return;
  const next = !state.camOn;
  try {
    if (next) {
      state.localVideoStream = await navigator.mediaDevices.getUserMedia({ video: true });
      state.camOn = true;
      renderVideoTile('local', `${state.user.name} (شما)`, state.localVideoStream, true);
    } else {
      if (state.localVideoStream) {
        state.localVideoStream.getTracks().forEach(t => t.stop());
        state.localVideoStream = null;
      }
      state.camOn = false;
      removeVideoTile('local');
    }
    $('btn-teacher-cam').classList.toggle('active-green', state.camOn);
    await updatePeerTracks();
    state.socket.emit('media:status', { micOn: state.micOn, camOn: state.camOn });
  } catch {
    toast('دسترسی به دوربین داده نشد.', 'error');
  }
};

function renderVideoTile(id, label, stream, muted = false) {
  let tile = document.getElementById(`vtile-${id}`);
  if (!tile) {
    tile = document.createElement('div');
    tile.className = 'video-tile';
    tile.id = `vtile-${id}`;
    tile.innerHTML = `<video autoplay playsinline ${muted ? 'muted' : ''}></video><div class="video-label"></div>`;
    $('video-dock').appendChild(tile);
  }
  tile.querySelector('video').srcObject = stream;
  tile.querySelector('.video-label').textContent = label;
}

function removeVideoTile(id) {
  const tile = document.getElementById(`vtile-${id}`);
  if (tile) tile.remove();
}

// شبکه WebRTC با الگوی Perfect Negotiation
const ICE_SERVERS = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };

function syncWebRTCPeers(participants) {
  const activeSocketIds = new Set();
  participants.forEach(p => {
    if (p.socketId === state.socket.id) return;
    activeSocketIds.add(p.socketId);
    if (!state.peers.has(p.socketId)) {
      createPeerConnection(p.socketId, p.name);
    }
  });
  for (const sid of state.peers.keys()) {
    if (!activeSocketIds.has(sid)) closePeer(sid);
  }
}

function createPeerConnection(peerSocketId, peerName) {
  const pc = new RTCPeerConnection(ICE_SERVERS);
  const polite = state.socket.id < peerSocketId;
  const peerObj = { pc, polite, makingOffer: false, ignoreOffer: false, name: peerName };
  state.peers.set(peerSocketId, peerObj);

  attachLocalTracksToPC(pc);

  pc.onicecandidate = ({ candidate }) => {
    if (candidate) {
      state.socket.emit('webrtc:signal', { targetSocketId: peerSocketId, data: { candidate } });
    }
  };

  pc.onnegotiationneeded = async () => {
    try {
      peerObj.makingOffer = true;
      await pc.setLocalDescription();
      state.socket.emit('webrtc:signal', {
        targetSocketId: peerSocketId,
        data: { description: pc.localDescription }
      });
    } catch (e) {
      console.error(e);
    } finally {
      peerObj.makingOffer = false;
    }
  };

  pc.ontrack = ({ track, streams }) => {
    const stream = streams[0] || new MediaStream([track]);
    if (track.kind === 'video') {
      renderVideoTile(peerSocketId, peerObj.name, stream, false);
      track.onended = () => removeVideoTile(peerSocketId);
    } else if (track.kind === 'audio') {
      let audioEl = document.getElementById(`audio-${peerSocketId}`);
      if (!audioEl) {
        audioEl = document.createElement('audio');
        audioEl.id = `audio-${peerSocketId}`;
        audioEl.autoplay = true;
        $('audio-container').appendChild(audioEl);
      }
      audioEl.srcObject = stream;
    }
  };

  return peerObj;
}

function attachLocalTracksToPC(pc) {
  const senders = pc.getSenders();
  const audioTrack = state.micOn && state.localAudioStream ? state.localAudioStream.getAudioTracks()[0] : null;
  const videoTrack = state.camOn && state.localVideoStream ? state.localVideoStream.getVideoTracks()[0] : null;

  const audioSender = senders.find(s => s.track?.kind === 'audio');
  if (audioTrack && !audioSender) pc.addTrack(audioTrack, state.localAudioStream);
  else if (!audioTrack && audioSender) pc.removeTrack(audioSender);

  const videoSender = senders.find(s => s.track?.kind === 'video');
  if (videoTrack && !videoSender) pc.addTrack(videoTrack, state.localVideoStream);
  else if (!videoTrack && videoSender) pc.removeTrack(videoSender);
}

async function updatePeerTracks() {
  for (const { pc } of state.peers.values()) {
    attachLocalTracksToPC(pc);
  }
}

async function handleWebRTCSignal({ fromSocketId, name, data }) {
  let peerObj = state.peers.get(fromSocketId);
  if (!peerObj) peerObj = createPeerConnection(fromSocketId, name);
  const { pc } = peerObj;

  try {
    if (data.description) {
      const offerCollision = data.description.type === 'offer' && (peerObj.makingOffer || pc.signalingState !== 'stable');
      peerObj.ignoreOffer = !peerObj.polite && offerCollision;
      if (peerObj.ignoreOffer) return;

      await pc.setRemoteDescription(data.description);
      if (data.description.type === 'offer') {
        await pc.setLocalDescription();
        state.socket.emit('webrtc:signal', {
          targetSocketId: fromSocketId,
          data: { description: pc.localDescription }
        });
      }
    } else if (data.candidate) {
      try {
        await pc.addIceCandidate(data.candidate);
      } catch (err) {
        if (!peerObj.ignoreOffer) throw err;
      }
    }
  } catch (err) {
    console.error('WebRTC Signal Error:', err);
  }
}

function closePeer(socketId) {
  const peer = state.peers.get(socketId);
  if (peer) {
    peer.pc.close();
    state.peers.delete(socketId);
  }
  removeVideoTile(socketId);
  const aud = document.getElementById(`audio-${socketId}`);
  if (aud) aud.remove();
}

// ------------------ ضبط کلاس روی کامپیوتر معلم ------------------
$('btn-record-class').onclick = async () => {
  if (state.mediaRecorder && state.mediaRecorder.state === 'recording') {
    stopRecordingIfActive();
    return;
  }
  try {
    const displayStream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 30 },
      audio: true
    });

    // ترکیب صدای میکروفون معلم (در صورت نیاز) با صدای صفحه
    const audioCtx = new AudioContext();
    const dest = audioCtx.createMediaStreamDestination();
    if (displayStream.getAudioTracks().length) {
      audioCtx.createMediaStreamSource(displayStream).connect(dest);
    }
    try {
      const micStream = state.localAudioStream || await navigator.mediaDevices.getUserMedia({ audio: true });
      audioCtx.createMediaStreamSource(micStream).connect(dest);
    } catch { /* اگر میکروفون نبود فقط تصویر و صدای سیستم ضبط شود */ }

    const combinedStream = new MediaStream([
      ...displayStream.getVideoTracks(),
      ...dest.stream.getAudioTracks()
    ]);

    state.recordedChunks = [];
    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
      ? 'video/webm;codecs=vp9,opus'
      : 'video/webm';

    state.mediaRecorder = new MediaRecorder(combinedStream, { mimeType });
    state.mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) state.recordedChunks.push(e.data);
    };
    state.mediaRecorder.onstop = () => {
      const blob = new Blob(state.recordedChunks, { type: 'video/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `class-${state.room?.cls.code || 'record'}-${Date.now()}.webm`;
      a.click();
      URL.revokeObjectURL(url);
      displayStream.getTracks().forEach(t => t.stop());
      toast('ویدیوی کلاس با موفقیت روی کامپیوتر شما ذخیره شد!', 'success');
    };

    displayStream.getVideoTracks()[0].onended = () => stopRecordingIfActive();
    state.mediaRecorder.start(1000);

    $('btn-record-class').classList.add('recording');
    $('btn-record-class').textContent = '⏹️ توقف و ذخیره ضبط';
    $('record-timer').classList.remove('hidden');
    state.recordSeconds = 0;
    state.recordInterval = setInterval(() => {
      state.recordSeconds++;
      const m = String(Math.floor(state.recordSeconds / 60)).padStart(2, '0');
      const s = String(state.recordSeconds % 60).padStart(2, '0');
      $('record-timer').textContent = `REC ${m}:${s}`;
    }, 1000);
  } catch (err) {
    toast('ضبط کلاس لغو شد.', 'info');
  }
};

function stopRecordingIfActive() {
  if (state.recordInterval) {
    clearInterval(state.recordInterval);
    state.recordInterval = null;
  }
  $('record-timer').classList.add('hidden');
  $('btn-record-class').classList.remove('recording');
  $('btn-record-class').textContent = '⏺️ ضبط کلاس روی کامپیوتر';
  if (state.mediaRecorder && state.mediaRecorder.state === 'recording') {
    state.mediaRecorder.stop();
  }
}

// ------------------ بازیابی نشست در رفرش صفحه ------------------
(async function init() {
  if (!state.token) return showView('auth-view');
  try {
    const { user } = await api('/api/auth/me');
    state.user = { id: user.userId, name: user.name, username: user.username, role: user.role };
    enterDashboard();
  } catch {
    logout();
  }
})();