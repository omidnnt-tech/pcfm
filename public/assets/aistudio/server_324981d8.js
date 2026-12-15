const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  maxHttpBufferSize: 1e7
});

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'omid1393';

const DATA_DIR = path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(__dirname, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'db.json');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// ------------------ دیتابیس JSON ------------------
function loadDB() {
  if (!fs.existsSync(DB_FILE)) {
    const initial = {
      settings: {
        teacherInviteCode: 'BBB-TEACH-1393'
      },
      users: [],
      classes: []
    };
    fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

function saveDB() {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf8');
}

const db = loadDB();
const sessions = new Map(); // token -> { userId, role, name, username }

// وضعیت زنده کلاس‌ها در رم
const liveRooms = new Map(); // code -> roomState

function getOrCreateLiveRoom(cls) {
  if (!liveRooms.has(cls.code)) {
    liveRooms.set(cls.code, {
      code: cls.code,
      participants: new Map(), // socketId -> { socketId, userId, name, role, handRaised, micOn, camOn }
      stage: { mode: 'whiteboard', wbPage: 1, fileId: null, filePage: 1 },
      wbBg: 'plain',
      strokes: {}, // contextKey -> Array<stroke>
      redoStacks: {}, // contextKey -> Array<stroke>
      chat: [] // { id, userId, name, role, text, time }
    });
  }
  return liveRooms.get(cls.code);
}

// ------------------ توابع امنیتی و کمکی ------------------
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  const test = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(test, 'hex'));
}

function createToken() {
  return crypto.randomBytes(24).toString('hex');
}

function generate7DigitCode() {
  let code;
  do {
    code = Math.floor(1000000 + Math.random() * 9000000).toString();
  } while (db.classes.some(c => c.code === code));
  return code;
}

function extractDocTextFallback(filePath) {
  try {
    const buf = fs.readFileSync(filePath);
    const matches = buf.toString('latin1').match(/[\x20-\x7E\r\n]{4,}/g) || [];
    const cleaned = matches
      .filter(s => !s.includes('Microsoft') && !s.includes('Root Entry'))
      .slice(0, 120)
      .join('\n');
    return cleaned || 'فایل .doc آپلود شد. برای مشاهده کامل می‌توانید فایل را دانلود کنید و هم‌زمان روی صفحه علامت‌گذاری کنید.';
  } catch {
    return 'فایل آپلود شد.';
  }
}

// ------------------ میدل‌ورها ------------------
app.use(express.json({ limit: '15mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(UPLOAD_DIR));

function authRequired(req, res, next) {
  const token = req.headers['x-auth-token'];
  const sess = sessions.get(token);
  if (!sess) return res.status(401).json({ error: 'نشست شما منقضی شده است. دوباره وارد شوید.' });
  if (sess.role !== 'admin') {
    const user = db.users.find(u => u.id === sess.userId);
    if (!user || user.banned) {
      sessions.delete(token);
      return res.status(403).json({ error: 'حساب کاربری شما مسدود یا حذف شده است.' });
    }
  }
  req.user = sess;
  next();
}

function adminRequired(req, res, next) {
  authRequired(req, res, () => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'دسترسی فقط برای مدیر مجاز است.' });
    next();
  });
}

// آپلود فایل با Multer
const storage = multer.diskStorage({
  destination: (_, __, cb) => cb(null, UPLOAD_DIR),
  filename: (_, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 30 * 1024 * 1024 }
});

// ------------------ مسیرهای احراز هویت ------------------
app.post('/api/auth/register', (req, res) => {
  const { name, username, password, role, teacherCode } = req.body;
  if (!name || !username || !password || !role) {
    return res.status(400).json({ error: 'لطفاً تمام فیلدها را پر کنید.' });
  }
  if (!['student', 'teacher'].includes(role)) {
    return res.status(400).json({ error: 'نقش نامعتبر است.' });
  }
  if (password.length < 4) {
    return res.status(400).json({ error: 'رمز عبور باید حداقل ۴ کاراکتر باشد.' });
  }
  const cleanUser = username.trim().toLowerCase();
  if (db.users.some(u => u.username === cleanUser)) {
    return res.status(400).json({ error: 'این نام کاربری قبلاً ثبت شده است.' });
  }

  // جلوگیری از ثبت‌نام دانش‌آموز به عنوان معلم
  if (role === 'teacher') {
    if (!teacherCode || teacherCode.trim() !== db.settings.teacherInviteCode) {
      return res.status(403).json({
        error: 'کد تایید معلم نادرست است! دانش‌آموزان امکان ثبت‌نام در بخش معلم را ندارند.'
      });
    }
  }

  const newUser = {
    id: crypto.randomUUID(),
    name: name.trim(),
    username: cleanUser,
    passwordHash: hashPassword(password),
    role,
    banned: false,
    createdAt: new Date().toISOString()
  };
  db.users.push(newUser);
  saveDB();

  const token = createToken();
  sessions.set(token, { userId: newUser.id, role: newUser.role, name: newUser.name, username: newUser.username });

  res.json({
    token,
    user: { id: newUser.id, name: newUser.name, username: newUser.username, role: newUser.role }
  });
});

app.post('/api/auth/login', (req, res) => {
  const { username, password, role } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'نام کاربری و رمز عبور الزامی است.' });
  }
  const user = db.users.find(u => u.username === username.trim().toLowerCase());
  if (!user || !verifyPassword(password, user.passwordHash)) {
    return res.status(401).json({ error: 'نام کاربری یا رمز عبور اشتباه است.' });
  }
  if (role && user.role !== role) {
    return res.status(403).json({
      error: user.role === 'teacher'
        ? 'این حساب متعلق به معلم است. لطفاً از تب ورود معلم وارد شوید.'
        : 'این حساب متعلق به دانش‌آموز است. اجازه ورود از بخش معلم ندارید.'
    });
  }
  if (user.banned) {
    return res.status(403).json({ error: 'حساب شما توسط مدیر سایت مسدود شده است.' });
  }

  const token = createToken();
  sessions.set(token, { userId: user.id, role: user.role, name: user.name, username: user.username });
  res.json({
    token,
    user: { id: user.id, name: user.name, username: user.username, role: user.role }
  });
});

app.post('/api/auth/admin-login', (req, res) => {
  const { password } = req.body;
  if (password !== ADMIN_PASSWORD) {
    return res.status(401).json({ error: 'رمز پنل مدیریت نادرست است.' });
  }
  const token = createToken();
  sessions.set(token, { userId: 'admin', role: 'admin', name: 'مدیر کل سیستم', username: 'admin' });
  res.json({
    token,
    user: { id: 'admin', name: 'مدیر کل سیستم', username: 'admin', role: 'admin' }
  });
});

app.get('/api/auth/me', authRequired, (req, res) => {
  res.json({ user: req.user });
});

// ------------------ مسیرهای کلاس ------------------
app.get('/api/classes/my', authRequired, (req, res) => {
  if (req.user.role !== 'teacher') return res.status(403).json({ error: 'فقط برای معلم' });
  const list = db.classes.filter(c => c.teacherId === req.user.userId);
  res.json({ classes: list });
});

app.post('/api/classes', authRequired, (req, res) => {
  if (req.user.role !== 'teacher') return res.status(403).json({ error: 'فقط معلم می‌تواند کلاس بسازد.' });
  const { title } = req.body;
  if (!title || !title.trim()) return res.status(400).json({ error: 'عنوان کلاس را وارد کنید.' });

  const cls = {
    id: crypto.randomUUID(),
    code: generate7DigitCode(),
    title: title.trim(),
    teacherId: req.user.userId,
    teacherName: req.user.name,
    active: true,
    chatLockedAll: false,
    mutedChatUserIds: [],
    bannedUserIds: [],
    micAllowedUserIds: [],
    files: [],
    createdAt: new Date().toISOString()
  };
  db.classes.push(cls);
  saveDB();
  res.json({ cls });
});

app.delete('/api/classes/:code', authRequired, (req, res) => {
  const idx = db.classes.findIndex(c => c.code === req.params.code);
  if (idx === -1) return res.status(404).json({ error: 'کلاس پیدا نشد.' });
  const cls = db.classes[idx];
  if (req.user.role !== 'admin' && cls.teacherId !== req.user.userId) {
    return res.status(403).json({ error: 'اجازه حذف این کلاس را ندارید.' });
  }
  io.to(cls.code).emit('room:kicked', { reason: 'این کلاس حذف شد.' });
  liveRooms.delete(cls.code);
  db.classes.splice(idx, 1);
  saveDB();
  res.json({ ok: true });
});

app.post('/api/classes/join', authRequired, (req, res) => {
  const { code } = req.body;
  if (!code || !/^\d{7}$/.test(code.trim())) {
    return res.status(400).json({ error: 'کد کلاس باید دقیقاً ۷ رقم باشد.' });
  }
  const cls = db.classes.find(c => c.code === code.trim());
  if (!cls) return res.status(404).json({ error: 'کلاسی با این کد ۷ رقمی پیدا نشد.' });
  if (!cls.active) return res.status(403).json({ error: 'این کلاس در حال حاضر غیرفعال شده است.' });
  if (cls.bannedUserIds.includes(req.user.userId)) {
    return res.status(403).json({ error: 'شما توسط معلم از این کلاس بن شده‌اید و اجازه ورود ندارید.' });
  }
  res.json({ cls: { code: cls.code, title: cls.title, teacherName: cls.teacherName, teacherId: cls.teacherId } });
});

// آپلود فایل در کلاس توسط معلم
app.post('/api/classes/:code/upload', authRequired, upload.single('file'), (req, res) => {
  const cls = db.classes.find(c => c.code === req.params.code);
  if (!cls) return res.status(404).json({ error: 'کلاس یافت نشد.' });
  if (req.user.role !== 'admin' && cls.teacherId !== req.user.userId) {
    return res.status(403).json({ error: 'فقط معلم کلاس می‌تواند فایل آپلود کند.' });
  }
  if (!req.file) return res.status(400).json({ error: 'فایلی انتخاب نشده است.' });

  const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
  const ext = path.extname(originalName).toLowerCase();

  let previewText = null;
  if (ext === '.txt') {
    previewText = fs.readFileSync(req.file.path, 'utf8');
  } else if (ext === '.doc') {
    previewText = extractDocTextFallback(req.file.path);
  }

  const fileRecord = {
    id: crypto.randomUUID(),
    name: originalName,
    ext,
    url: `/uploads/${req.file.filename}`,
    previewText,
    uploadedAt: new Date().toISOString()
  };

  cls.files.push(fileRecord);
  saveDB();

  const room = getOrCreateLiveRoom(cls);
  room.stage = { mode: 'file', wbPage: room.stage.wbPage, fileId: fileRecord.id, filePage: 1 };

  io.to(cls.code).emit('room:file-added', { file: fileRecord, stage: room.stage });
  res.json({ file: fileRecord, stage: room.stage });
});

// ------------------ مسیرهای پنل مدیر ------------------
app.get('/api/admin/overview', adminRequired, (req, res) => {
  const users = db.users.map(u => ({
    id: u.id,
    name: u.name,
    username: u.username,
    role: u.role,
    banned: u.banned,
    createdAt: u.createdAt
  }));
  const classes = db.classes.map(c => {
    const live = liveRooms.get(c.code);
    return {
      ...c,
      onlineCount: live ? live.participants.size : 0
    };
  });
  res.json({ users, classes, settings: db.settings });
});

app.post('/api/admin/settings', adminRequired, (req, res) => {
  const { teacherInviteCode } = req.body;
  if (!teacherInviteCode || teacherInviteCode.trim().length < 3) {
    return res.status(400).json({ error: 'کد دعوت معلم حداقل باید ۳ کاراکتر باشد.' });
  }
  db.settings.teacherInviteCode = teacherInviteCode.trim();
  saveDB();
  res.json({ settings: db.settings });
});

app.post('/api/admin/users', adminRequired, (req, res) => {
  const { name, username, password, role } = req.body;
  if (!name || !username || !password || !['student', 'teacher'].includes(role)) {
    return res.status(400).json({ error: 'اطلاعات کاربر ناقص است.' });
  }
  const cleanUser = username.trim().toLowerCase();
  if (db.users.some(u => u.username === cleanUser)) {
    return res.status(400).json({ error: 'نام کاربری تکراری است.' });
  }
  const user = {
    id: crypto.randomUUID(),
    name: name.trim(),
    username: cleanUser,
    passwordHash: hashPassword(password),
    role,
    banned: false,
    createdAt: new Date().toISOString()
  };
  db.users.push(user);
  saveDB();
  res.json({ user });
});

app.patch('/api/admin/users/:id', adminRequired, (req, res) => {
  const user = db.users.find(u => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: 'کاربر یافت نشد.' });

  if (typeof req.body.banned === 'boolean') user.banned = req.body.banned;
  if (req.body.name) user.name = req.body.name.trim();
  if (['student', 'teacher'].includes(req.body.role)) user.role = req.body.role;
  if (req.body.password && req.body.password.length >= 4) {
    user.passwordHash = hashPassword(req.body.password);
  }
  saveDB();

  if (user.banned) {
    for (const [code, room] of liveRooms.entries()) {
      for (const [sockId, p] of room.participants.entries()) {
        if (p.userId === user.id) {
          io.to(sockId).emit('room:kicked', { reason: 'حساب شما توسط مدیر مسدود شد.' });
        }
      }
    }
  }
  res.json({ ok: true });
});

app.delete('/api/admin/users/:id', adminRequired, (req, res) => {
  const idx = db.users.findIndex(u => u.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'کاربر یافت نشد.' });
  const removed = db.users.splice(idx, 1)[0];
  saveDB();
  for (const [, room] of liveRooms.entries()) {
    for (const [sockId, p] of room.participants.entries()) {
      if (p.userId === removed.id) {
        io.to(sockId).emit('room:kicked', { reason: 'حساب شما توسط مدیر حذف شد.' });
      }
    }
  }
  res.json({ ok: true });
});

app.patch('/api/admin/classes/:code', adminRequired, (req, res) => {
  const cls = db.classes.find(c => c.code === req.params.code);
  if (!cls) return res.status(404).json({ error: 'کلاس یافت نشد.' });

  if (typeof req.body.active === 'boolean') {
    cls.active = req.body.active;
    if (!cls.active) {
      io.to(cls.code).emit('room:kicked', { reason: 'این کلاس توسط مدیر غیرفعال شد.' });
    }
  }
  if (req.body.unbanUserId) {
    cls.bannedUserIds = cls.bannedUserIds.filter(id => id !== req.body.unbanUserId);
  }
  if (req.body.clearAllBans) {
    cls.bannedUserIds = [];
  }
  saveDB();
  res.json({ cls });
});

// ------------------ ارتباط زنده Socket.io و WebRTC ------------------
io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  const sess = sessions.get(token);
  if (!sess) return next(new Error('Unauthorized'));
  socket.user = sess;
  next();
});

function broadcastParticipants(code) {
  const room = liveRooms.get(code);
  const cls = db.classes.find(c => c.code === code);
  if (!room || !cls) return;

  const list = Array.from(room.participants.values()).map(p => ({
    ...p,
    micAllowed: p.role === 'teacher' || p.role === 'admin' || cls.micAllowedUserIds.includes(p.userId),
    chatMuted: cls.mutedChatUserIds.includes(p.userId)
  }));

  io.to(code).emit('room:participants', {
    participants: list,
    chatLockedAll: cls.chatLockedAll,
    micAllowedUserIds: cls.micAllowedUserIds,
    mutedChatUserIds: cls.mutedChatUserIds
  });
}

io.on('connection', (socket) => {
  socket.on('room:join', ({ code }) => {
    const cls = db.classes.find(c => c.code === code);
    if (!cls || !cls.active) {
      return socket.emit('room:kicked', { reason: 'کلاس در دسترس نیست.' });
    }
    if (cls.bannedUserIds.includes(socket.user.userId)) {
      return socket.emit('room:kicked', { reason: 'شما از این کلاس بن شده‌اید.' });
    }

    if (socket.currentRoom) {
      socket.leave(socket.currentRoom);
    }

    socket.currentRoom = code;
    socket.join(code);

    const room = getOrCreateLiveRoom(cls);
    const isHost = socket.user.role === 'admin' || cls.teacherId === socket.user.userId;

    room.participants.set(socket.id, {
      socketId: socket.id,
      userId: socket.user.userId,
      name: socket.user.name,
      role: isHost ? 'teacher' : 'student',
      handRaised: false,
      micOn: false,
      camOn: false
    });

    socket.emit('room:state', {
      cls: {
        code: cls.code,
        title: cls.title,
        teacherName: cls.teacherName,
        teacherId: cls.teacherId,
        chatLockedAll: cls.chatLockedAll,
        mutedChatUserIds: cls.mutedChatUserIds,
        micAllowedUserIds: cls.micAllowedUserIds,
        files: cls.files
      },
      isHost,
      stage: room.stage,
      wbBg: room.wbBg,
      strokes: room.strokes,
      chat: room.chat
    });

    broadcastParticipants(code);
  });

  function isRoomHost(code) {
    const cls = db.classes.find(c => c.code === code);
    if (!cls) return false;
    return socket.user.role === 'admin' || cls.teacherId === socket.user.userId;
  }

  // دست گرفتن دانش‌آموز
  socket.on('room:raise-hand', ({ raised }) => {
    const code = socket.currentRoom;
    const room = liveRooms.get(code);
    if (!room) return;
    const p = room.participants.get(socket.id);
    if (!p) return;
    p.handRaised = !!raised;
    broadcastParticipants(code);
  });

  // اجازه میکروفون توسط معلم
  socket.on('room:toggle-mic-permission', ({ targetUserId, allowed }) => {
    const code = socket.currentRoom;
    if (!isRoomHost(code)) return;
    const cls = db.classes.find(c => c.code === code);
    const room = liveRooms.get(code);
    if (!cls || !room) return;

    if (allowed) {
      if (!cls.micAllowedUserIds.includes(targetUserId)) cls.micAllowedUserIds.push(targetUserId);
    } else {
      cls.micAllowedUserIds = cls.micAllowedUserIds.filter(id => id !== targetUserId);
      for (const [sid, p] of room.participants.entries()) {
        if (p.userId === targetUserId) {
          p.micOn = false;
          io.to(sid).emit('room:force-mute-mic');
        }
      }
    }
    saveDB();
    broadcastParticipants(code);
  });

  // بستن چت برای همه
  socket.on('room:toggle-chat-all', ({ locked }) => {
    const code = socket.currentRoom;
    if (!isRoomHost(code)) return;
    const cls = db.classes.find(c => c.code === code);
    if (!cls) return;
    cls.chatLockedAll = !!locked;
    saveDB();
    broadcastParticipants(code);
  });

  // بستن چت برای یک دانش‌آموز خاص
  socket.on('room:toggle-chat-user', ({ targetUserId, muted }) => {
    const code = socket.currentRoom;
    if (!isRoomHost(code)) return;
    const cls = db.classes.find(c => c.code === code);
    if (!cls) return;
    if (muted) {
      if (!cls.mutedChatUserIds.includes(targetUserId)) cls.mutedChatUserIds.push(targetUserId);
    } else {
      cls.mutedChatUserIds = cls.mutedChatUserIds.filter(id => id !== targetUserId);
    }
    saveDB();
    broadcastParticipants(code);
  });

  // بن کردن دانش‌آموز توسط معلم
  socket.on('room:ban-user', ({ targetUserId }) => {
    const code = socket.currentRoom;
    if (!isRoomHost(code)) return;
    const cls = db.classes.find(c => c.code === code);
    const room = liveRooms.get(code);
    if (!cls || !room || targetUserId === cls.teacherId) return;

    if (!cls.bannedUserIds.includes(targetUserId)) {
      cls.bannedUserIds.push(targetUserId);
      saveDB();
    }
    for (const [sid, p] of room.participants.entries()) {
      if (p.userId === targetUserId) {
        io.to(sid).emit('room:kicked', { reason: 'شما توسط معلم از این کلاس بن شدید.' });
      }
    }
  });

  // ارسال پیام چت
  socket.on('room:chat', ({ text }) => {
    const code = socket.currentRoom;
    const cls = db.classes.find(c => c.code === code);
    const room = liveRooms.get(code);
    if (!cls || !room || !text || !text.trim()) return;

    const host = isRoomHost(code);
    if (!host && (cls.chatLockedAll || cls.mutedChatUserIds.includes(socket.user.userId))) {
      return;
    }

    const msg = {
      id: crypto.randomUUID(),
      userId: socket.user.userId,
      name: socket.user.name,
      role: host ? 'teacher' : 'student',
      text: text.trim().slice(0, 600),
      time: new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })
    };
    room.chat.push(msg);
    if (room.chat.length > 200) room.chat.shift();
    io.to(code).emit('room:chat', msg);
  });

  // تغییر صفحه یا فایل فعال
  socket.on('room:stage-change', (stage) => {
    const code = socket.currentRoom;
    if (!isRoomHost(code)) return;
    const room = liveRooms.get(code);
    if (!room) return;
    room.stage = { ...room.stage, ...stage };
    io.to(code).emit('room:stage-change', room.stage);
  });

  // ابزارهای تخته سفید و حاشیه‌نویسی روی فایل
  socket.on('wb:stroke', ({ contextKey, stroke }) => {
    const code = socket.currentRoom;
    if (!isRoomHost(code)) return;
    const room = liveRooms.get(code);
    if (!room) return;
    if (!room.strokes[contextKey]) room.strokes[contextKey] = [];
    room.strokes[contextKey].push(stroke);
    room.redoStacks[contextKey] = [];
    socket.to(code).emit('wb:stroke', { contextKey, stroke });
  });

  socket.on('wb:undo', ({ contextKey }) => {
    const code = socket.currentRoom;
    if (!isRoomHost(code)) return;
    const room = liveRooms.get(code);
    if (!room || !room.strokes[contextKey]?.length) return;
    const last = room.strokes[contextKey].pop();
    if (!room.redoStacks[contextKey]) room.redoStacks[contextKey] = [];
    room.redoStacks[contextKey].push(last);
    io.to(code).emit('wb:sync-context', { contextKey, strokes: room.strokes[contextKey] });
  });

  socket.on('wb:redo', ({ contextKey }) => {
    const code = socket.currentRoom;
    if (!isRoomHost(code)) return;
    const room = liveRooms.get(code);
    if (!room || !room.redoStacks[contextKey]?.length) return;
    const item = room.redoStacks[contextKey].pop();
    if (!room.strokes[contextKey]) room.strokes[contextKey] = [];
    room.strokes[contextKey].push(item);
    io.to(code).emit('wb:sync-context', { contextKey, strokes: room.strokes[contextKey] });
  });

  socket.on('wb:clear', ({ contextKey }) => {
    const code = socket.currentRoom;
    if (!isRoomHost(code)) return;
    const room = liveRooms.get(code);
    if (!room) return;
    room.strokes[contextKey] = [];
    room.redoStacks[contextKey] = [];
    io.to(code).emit('wb:sync-context', { contextKey, strokes: [] });
  });

  socket.on('wb:bg', ({ bgType }) => {
    const code = socket.currentRoom;
    if (!isRoomHost(code)) return;
    const room = liveRooms.get(code);
    if (!room) return;
    room.wbBg = bgType;
    io.to(code).emit('wb:bg', { bgType });
  });

  socket.on('wb:laser', (payload) => {
    const code = socket.currentRoom;
    if (!isRoomHost(code)) return;
    socket.to(code).emit('wb:laser', payload);
  });

  // وضعیت میکروفون و دوربین + سیگنالینگ WebRTC
  socket.on('media:status', ({ micOn, camOn }) => {
    const code = socket.currentRoom;
    const room = liveRooms.get(code);
    const cls = db.classes.find(c => c.code === code);
    if (!room || !cls) return;
    const p = room.participants.get(socket.id);
    if (!p) return;

    const host = isRoomHost(code);
    const canMic = host || cls.micAllowedUserIds.includes(socket.user.userId);
    p.micOn = canMic ? !!micOn : false;
    p.camOn = host ? !!camOn : false;
    broadcastParticipants(code);
  });

  socket.on('webrtc:signal', ({ targetSocketId, data }) => {
    io.to(targetSocketId).emit('webrtc:signal', {
      fromSocketId: socket.id,
      userId: socket.user.userId,
      name: socket.user.name,
      role: socket.user.role,
      data
    });
  });

  const handleLeave = () => {
    const code = socket.currentRoom;
    if (!code) return;
    const room = liveRooms.get(code);
    if (room) {
      room.participants.delete(socket.id);
      socket.to(code).emit('webrtc:peer-left', { socketId: socket.id });
      broadcastParticipants(code);
    }
    socket.leave(code);
    socket.currentRoom = null;
  };

  socket.on('room:leave', handleLeave);
  socket.on('disconnect', handleLeave);
});

server.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
  console.log(`Default Teacher Invite Code: ${db.settings.teacherInviteCode}`);
  console.log(`Admin Password: ${ADMIN_PASSWORD}`);
});