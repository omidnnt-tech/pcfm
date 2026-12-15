import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import http from 'http';
import { Server } from 'socket.io';
import type { Socket } from 'socket.io';
import multer from 'multer';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type {
  ClassFileRecord,
  ChatMessage,
  PollState,
  StageState,
  TeacherClassRecord,
  WbBgType,
  WbStroke,
} from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const UPLOAD_DIR = path.resolve(__dirname, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const SESSION_COOKIE = 'bbb_session';
const ALLOWED_UPLOAD_EXTS = new Set([
  '.pdf',
  '.doc',
  '.docx',
  '.txt',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.ppt',
  '.pptx',
]);

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

interface DbUser {
  id: string;
  name: string;
  username: string;
  passwordHash: string;
  role: 'student' | 'teacher';
  banned: boolean;
  createdAt: string;
}

interface DbSchema {
  settings: {
    teacherInviteCode: string;
    adminPasswordHash?: string;
  };
  users: DbUser[];
  classes: TeacherClassRecord[];
}

interface SessionData {
  userId: string;
  role: 'student' | 'teacher' | 'admin';
  name: string;
  username: string;
}

interface LiveParticipant {
  socketId: string;
  userId: string;
  name: string;
  role: 'teacher' | 'student';
  handRaised: boolean;
  micOn: boolean;
  camOn: boolean;
}

interface LiveRoomState {
  code: string;
  participants: Map<string, LiveParticipant>;
  stage: StageState;
  wbBackgrounds: Record<string, WbBgType>;
  strokes: Record<string, WbStroke[]>;
  redoStacks: Record<string, WbStroke[]>;
  chat: ChatMessage[];
  poll: PollState | null;
}

interface AuthedRequest extends Request {
  user?: SessionData;
}

interface AuthedSocket extends Socket {
  user?: SessionData;
  currentRoom?: string | null;
}

function generateInviteCode(): string {
  return `TCH-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function loadDB(): DbSchema {
  if (!fs.existsSync(DB_FILE)) {
    const initial: DbSchema = {
      settings: {
        teacherInviteCode: process.env.TEACHER_INVITE_CODE?.trim() || generateInviteCode(),
      },
      users: [],
      classes: [],
    };
    fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) as DbSchema;
  if (!parsed.settings) {
    parsed.settings = { teacherInviteCode: generateInviteCode() };
  }
  if (!parsed.settings.teacherInviteCode) {
    parsed.settings.teacherInviteCode = generateInviteCode();
  }
  if (!Array.isArray(parsed.users)) parsed.users = [];
  if (!Array.isArray(parsed.classes)) parsed.classes = [];
  return parsed;
}

function saveDB() {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf8');
}

const db = loadDB();
const sessions = new Map<string, SessionData>();
const liveRooms = new Map<string, LiveRoomState>();

function getOrCreateLiveRoom(cls: TeacherClassRecord): LiveRoomState {
  let existing = liveRooms.get(cls.code);
  if (!existing) {
    existing = {
      code: cls.code,
      participants: new Map(),
      stage: { mode: 'whiteboard', wbPage: 1, wbTotalPages: 1, fileId: null, filePage: 1 },
      wbBackgrounds: { 'wb-1': 'plain' },
      strokes: {},
      redoStacks: {},
      chat: [],
      poll: null,
    };
    liveRooms.set(cls.code, existing);
  }
  return existing;
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, hash] = parts;
  const test = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(test, 'hex'));
}

function constantTimeCompare(a: string, b: string): boolean {
  const aHash = crypto.createHash('sha256').update(a).digest();
  const bHash = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(aHash, bHash);
}

function verifyAdminPasscode(input: string): boolean {
  const envAdmin = process.env.ADMIN_PASSWORD?.trim();
  if (envAdmin) {
    return constantTimeCompare(input, envAdmin);
  }
  if (db.settings.adminPasswordHash) {
    return verifyPassword(input, db.settings.adminPasswordHash);
  }
  return false;
}

function createToken(): string {
  return crypto.randomBytes(24).toString('hex');
}

function generate7DigitCode(): string {
  let code = '';
  do {
    code = Math.floor(1000000 + Math.random() * 9000000).toString();
  } while (db.classes.some((c) => c.code === code));
  return code;
}

function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  cookieHeader.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  });
  return out;
}

function extractTokenFromReq(req: Request): { token: string | null; viaCookie: boolean } {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return { token: authHeader.slice(7).trim(), viaCookie: false };
  }
  const xAuth = req.headers['x-auth-token'];
  if (typeof xAuth === 'string' && xAuth.trim()) {
    return { token: xAuth.trim(), viaCookie: false };
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE]) {
    return { token: cookies[SESSION_COOKIE], viaCookie: true };
  }
  return { token: null, viaCookie: false };
}

function setSessionCookie(req: Request, res: Response, token: string) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const attrs = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'Max-Age=604800',
  ];
  if (isHttps) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: Request, res: Response) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const attrs = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function isSameOriginMutationAllowed(req: Request): boolean {
  if (req.headers['x-requested-with'] === 'XMLHttpRequest') return true;
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (typeof origin === 'string' && typeof host === 'string') {
    try {
      const originHost = new URL(origin).host;
      return originHost === host;
    } catch {
      return false;
    }
  }
  return false;
}

function extractDocTextFallback(filePath: string): string {
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(UPLOAD_DIR + path.sep)) {
    return 'مسیر فایل نامعتبر است.';
  }
  try {
    const buf = fs.readFileSync(resolved);
    const matches = buf.toString('latin1').match(/[\x20-\x7E\r\n]{4,}/g) || [];
    const cleaned = matches
      .filter((s) => !s.includes('Microsoft') && !s.includes('Root Entry'))
      .slice(0, 120)
      .join('\n');
    return (
      cleaned ||
      'فایل .doc آپلود شد. برای مشاهده کامل می‌توانید فایل را دانلود کنید و هم‌زمان روی صفحه علامت‌گذاری کنید.'
    );
  } catch {
    return 'فایل آپلود شد.';
  }
}

const app = express();
app.set('trust proxy', 1);

const server = http.createServer(app);

function isAllowedOrigin(origin: string | undefined, hostHeader: string | undefined): boolean {
  if (!origin) return true;
  try {
    const originUrl = new URL(origin);
    if (hostHeader && originUrl.host === hostHeader) return true;
    const appUrl = process.env.APP_URL?.trim();
    if (appUrl) {
      const appHost = new URL(appUrl).host;
      if (originUrl.host === appHost) return true;
    }
    if (originUrl.hostname === 'localhost' || originUrl.hostname === '127.0.0.1') return true;
  } catch {
    return false;
  }
  return false;
}

const io = new Server(server, {
  cors: {
    origin: (origin, callback) => {
      callback(null, isAllowedOrigin(origin, undefined));
    },
    credentials: true,
  },
  maxHttpBufferSize: 1e7,
});

app.use(express.json({ limit: '15mb' }));

app.use('/uploads', (_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});
app.use('/uploads', express.static(UPLOAD_DIR));

function authRequired(req: AuthedRequest, res: Response, next: NextFunction) {
  const { token, viaCookie } = extractTokenFromReq(req);
  if (!token) {
    res.status(401).json({ error: 'نشست شما منقضی شده است. دوباره وارد شوید.' });
    return;
  }
  if (viaCookie && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    if (!isSameOriginMutationAllowed(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
  }
  const sess = sessions.get(token);
  if (!sess) {
    res.status(401).json({ error: 'نشست شما منقضی شده است. دوباره وارد شوید.' });
    return;
  }
  if (sess.role !== 'admin') {
    const user = db.users.find((u) => u.id === sess.userId);
    if (!user || user.banned) {
      sessions.delete(token);
      res.status(403).json({ error: 'حساب کاربری شما مسدود یا حذف شده است.' });
      return;
    }
  }
  req.user = sess;
  next();
}

function adminRequired(req: AuthedRequest, res: Response, next: NextFunction) {
  authRequired(req, res, () => {
    if (req.user?.role !== 'admin') {
      res.status(403).json({ error: 'دسترسی فقط برای مدیر مجاز است.' });
      return;
    }
    next();
  });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const ext = path.extname(originalName).toLowerCase();
    const safeExt = ALLOWED_UPLOAD_EXTS.has(ext) ? ext : '.bin';
    cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 30 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const ext = path.extname(originalName).toLowerCase();
    if (!ALLOWED_UPLOAD_EXTS.has(ext)) {
      cb(new Error('این پسوند فایل مجاز نیست.'));
      return;
    }
    cb(null, true);
  },
});

// ------------------ Auth Routes ------------------
app.get('/api/auth/admin-status', (_req, res) => {
  const hasEnvAdmin = Boolean(process.env.ADMIN_PASSWORD?.trim());
  const needsSetup = !hasEnvAdmin && !db.settings.adminPasswordHash;
  res.json({ needsSetup });
});

app.post('/api/auth/admin-setup', (req, res) => {
  const hasEnvAdmin = Boolean(process.env.ADMIN_PASSWORD?.trim());
  if (hasEnvAdmin || db.settings.adminPasswordHash) {
    res.status(403).json({ error: 'رمز مدیر قبلاً تنظیم شده است.' });
    return;
  }
  const { password, teacherInviteCode } = req.body as {
    password?: string;
    teacherInviteCode?: string;
  };
  if (!password || password.length < 6) {
    res.status(400).json({ error: 'رمز مدیر باید حداقل ۶ کاراکتر باشد.' });
    return;
  }
  db.settings.adminPasswordHash = hashPassword(password);
  if (teacherInviteCode && teacherInviteCode.trim().length >= 3) {
    db.settings.teacherInviteCode = teacherInviteCode.trim();
  }
  saveDB();

  const token = createToken();
  sessions.set(token, {
    userId: 'admin',
    role: 'admin',
    name: 'مدیر کل سیستم',
    username: 'admin',
  });
  setSessionCookie(req, res, token);
  res.json({
    token,
    user: { id: 'admin', name: 'مدیر کل سیستم', username: 'admin', role: 'admin' },
  });
});

app.post('/api/auth/register', (req, res) => {
  const { name, username, password, role, teacherCode } = req.body as {
    name?: string;
    username?: string;
    password?: string;
    role?: string;
    teacherCode?: string;
  };
  if (!name || !username || !password || !role) {
    res.status(400).json({ error: 'لطفاً تمام فیلدها را پر کنید.' });
    return;
  }
  if (role !== 'student' && role !== 'teacher') {
    res.status(400).json({ error: 'نقش نامعتبر است.' });
    return;
  }
  if (password.length < 4) {
    res.status(400).json({ error: 'رمز عبور باید حداقل ۴ کاراکتر باشد.' });
    return;
  }
  const cleanUser = username.trim().toLowerCase();
  if (db.users.some((u) => u.username === cleanUser)) {
    res.status(400).json({ error: 'این نام کاربری قبلاً ثبت شده است.' });
    return;
  }

  if (role === 'teacher') {
    if (!teacherCode || !constantTimeCompare(teacherCode.trim(), db.settings.teacherInviteCode)) {
      res.status(403).json({
        error: 'کد دعوت معلم نادرست است! دانش‌آموزان امکان ثبت‌نام در بخش معلم را ندارند.',
      });
      return;
    }
  }

  const newUser: DbUser = {
    id: crypto.randomUUID(),
    name: name.trim(),
    username: cleanUser,
    passwordHash: hashPassword(password),
    role,
    banned: false,
    createdAt: new Date().toISOString(),
  };
  db.users.push(newUser);
  saveDB();

  const token = createToken();
  sessions.set(token, {
    userId: newUser.id,
    role: newUser.role,
    name: newUser.name,
    username: newUser.username,
  });
  setSessionCookie(req, res, token);

  res.json({
    token,
    user: { id: newUser.id, name: newUser.name, username: newUser.username, role: newUser.role },
  });
});

app.post('/api/auth/login', (req, res) => {
  const { username, password, role } = req.body as {
    username?: string;
    password?: string;
    role?: string;
  };
  if (!username || !password) {
    res.status(400).json({ error: 'نام کاربری و رمز عبور الزامی است.' });
    return;
  }
  const user = db.users.find((u) => u.username === username.trim().toLowerCase());
  if (!user || !verifyPassword(password, user.passwordHash)) {
    res.status(401).json({ error: 'نام کاربری یا رمز عبور اشتباه است.' });
    return;
  }
  if (role && user.role !== role) {
    res.status(403).json({
      error:
        user.role === 'teacher'
          ? 'این حساب متعلق به معلم است. لطفاً از تب ورود معلم وارد شوید.'
          : 'این حساب متعلق به دانش‌آموز است. اجازه ورود از بخش معلم ندارید.',
    });
    return;
  }
  if (user.banned) {
    res.status(403).json({ error: 'حساب شما توسط مدیر سایت مسدود شده است.' });
    return;
  }

  const token = createToken();
  sessions.set(token, {
    userId: user.id,
    role: user.role,
    name: user.name,
    username: user.username,
  });
  setSessionCookie(req, res, token);

  res.json({
    token,
    user: { id: user.id, name: user.name, username: user.username, role: user.role },
  });
});

app.post('/api/auth/admin-login', (req, res) => {
  const { password } = req.body as { password?: string };
  if (!password || !verifyAdminPasscode(password)) {
    res.status(401).json({ error: 'رمز پنل مدیریت نادرست است.' });
    return;
  }
  const token = createToken();
  sessions.set(token, {
    userId: 'admin',
    role: 'admin',
    name: 'مدیر کل سیستم',
    username: 'admin',
  });
  setSessionCookie(req, res, token);
  res.json({
    token,
    user: { id: 'admin', name: 'مدیر کل سیستم', username: 'admin', role: 'admin' },
  });
});

app.post('/api/auth/logout', (req, res) => {
  const { token } = extractTokenFromReq(req);
  if (token) sessions.delete(token);
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.get('/api/auth/me', authRequired, (req: AuthedRequest, res) => {
  const { token } = extractTokenFromReq(req);
  res.json({
    token,
    user: {
      id: req.user!.userId,
      name: req.user!.name,
      username: req.user!.username,
      role: req.user!.role,
    },
  });
});

// ------------------ Class Routes ------------------
app.get('/api/classes/my', authRequired, (req: AuthedRequest, res) => {
  if (req.user?.role !== 'teacher') {
    res.status(403).json({ error: 'فقط برای معلم مجاز است.' });
    return;
  }
  const list = db.classes.filter((c) => c.teacherId === req.user!.userId);
  res.json({ classes: list });
});

app.post('/api/classes', authRequired, (req: AuthedRequest, res) => {
  if (req.user?.role !== 'teacher') {
    res.status(403).json({ error: 'فقط معلم می‌تواند کلاس بسازد.' });
    return;
  }
  const { title } = req.body as { title?: string };
  if (!title || !title.trim()) {
    res.status(400).json({ error: 'عنوان کلاس را وارد کنید.' });
    return;
  }

  const cls: TeacherClassRecord = {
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
    createdAt: new Date().toISOString(),
  };
  db.classes.push(cls);
  saveDB();
  res.json({ cls });
});

app.delete('/api/classes/:code', authRequired, (req: AuthedRequest, res) => {
  const idx = db.classes.findIndex((c) => c.code === req.params.code);
  if (idx === -1) {
    res.status(404).json({ error: 'کلاس پیدا نشد.' });
    return;
  }
  const cls = db.classes[idx];
  if (req.user?.role !== 'admin' && cls.teacherId !== req.user?.userId) {
    res.status(403).json({ error: 'اجازه حذف این کلاس را ندارید.' });
    return;
  }
  io.to(cls.code).emit('room:kicked', { reason: 'این کلاس حذف شد.' });
  liveRooms.delete(cls.code);
  db.classes.splice(idx, 1);
  saveDB();
  res.json({ ok: true });
});

app.post('/api/classes/join', authRequired, (req: AuthedRequest, res) => {
  const { code } = req.body as { code?: string };
  if (!code || !/^\d{7}$/.test(code.trim())) {
    res.status(400).json({ error: 'کد کلاس باید دقیقاً ۷ رقم باشد.' });
    return;
  }
  const cls = db.classes.find((c) => c.code === code.trim());
  if (!cls) {
    res.status(404).json({ error: 'کلاسی با این کد ۷ رقمی پیدا نشد.' });
    return;
  }
  if (!cls.active) {
    res.status(403).json({ error: 'این کلاس در حال حاضر غیرفعال شده است.' });
    return;
  }
  if (cls.bannedUserIds.includes(req.user!.userId)) {
    res.status(403).json({ error: 'شما توسط معلم از این کلاس بن شده‌اید و اجازه ورود ندارید.' });
    return;
  }
  res.json({
    cls: {
      code: cls.code,
      title: cls.title,
      teacherName: cls.teacherName,
      teacherId: cls.teacherId,
    },
  });
});

app.post('/api/classes/:code/upload', authRequired, (req: AuthedRequest, res) => {
  upload.single('file')(req, res, (err) => {
    if (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در آپلود فایل.' });
      return;
    }
    const cls = db.classes.find((c) => c.code === req.params.code);
    if (!cls) {
      res.status(404).json({ error: 'کلاس یافت نشد.' });
      return;
    }
    if (req.user?.role !== 'admin' && cls.teacherId !== req.user?.userId) {
      res.status(403).json({ error: 'فقط معلم کلاس می‌تواند فایل آپلود کند.' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'فایلی انتخاب نشده است.' });
      return;
    }

    const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
    const ext = path.extname(originalName).toLowerCase();
    const resolvedFilePath = path.resolve(req.file.path);
    if (!resolvedFilePath.startsWith(UPLOAD_DIR + path.sep)) {
      res.status(400).json({ error: 'مسیر فایل نامعتبر است.' });
      return;
    }

    let previewText: string | null = null;
    if (ext === '.txt') {
      previewText = fs.readFileSync(resolvedFilePath, 'utf8');
    } else if (ext === '.doc') {
      previewText = extractDocTextFallback(resolvedFilePath);
    }

    const fileRecord: ClassFileRecord = {
      id: crypto.randomUUID(),
      name: originalName,
      ext,
      url: `/uploads/${req.file.filename}`,
      previewText,
      uploadedAt: new Date().toISOString(),
    };

    cls.files.push(fileRecord);
    saveDB();

    const room = getOrCreateLiveRoom(cls);
    room.stage = {
      mode: 'file',
      wbPage: room.stage.wbPage,
      wbTotalPages: room.stage.wbTotalPages,
      fileId: fileRecord.id,
      filePage: 1,
    };

    io.to(cls.code).emit('room:file-added', { file: fileRecord, stage: room.stage });
    res.json({ file: fileRecord, stage: room.stage });
  });
});

// ------------------ Admin Routes ------------------
app.get('/api/admin/overview', adminRequired, (_req, res) => {
  const users = db.users.map((u) => ({
    id: u.id,
    name: u.name,
    username: u.username,
    role: u.role,
    banned: u.banned,
    createdAt: u.createdAt,
  }));
  const classes = db.classes.map((c) => {
    const live = liveRooms.get(c.code);
    return {
      ...c,
      onlineCount: live ? live.participants.size : 0,
    };
  });
  res.json({
    users,
    classes,
    settings: { teacherInviteCode: db.settings.teacherInviteCode },
  });
});

app.post('/api/admin/settings', adminRequired, (req, res) => {
  const { teacherInviteCode } = req.body as { teacherInviteCode?: string };
  if (!teacherInviteCode || teacherInviteCode.trim().length < 3) {
    res.status(400).json({ error: 'کد دعوت معلم حداقل باید ۳ کاراکتر باشد.' });
    return;
  }
  db.settings.teacherInviteCode = teacherInviteCode.trim();
  saveDB();
  res.json({ settings: { teacherInviteCode: db.settings.teacherInviteCode } });
});

app.post('/api/admin/users', adminRequired, (req, res) => {
  const { name, username, password, role } = req.body as {
    name?: string;
    username?: string;
    password?: string;
    role?: string;
  };
  if (!name || !username || !password || (role !== 'student' && role !== 'teacher')) {
    res.status(400).json({ error: 'اطلاعات کاربر ناقص است.' });
    return;
  }
  const cleanUser = username.trim().toLowerCase();
  if (db.users.some((u) => u.username === cleanUser)) {
    res.status(400).json({ error: 'نام کاربری تکراری است.' });
    return;
  }
  const user: DbUser = {
    id: crypto.randomUUID(),
    name: name.trim(),
    username: cleanUser,
    passwordHash: hashPassword(password),
    role,
    banned: false,
    createdAt: new Date().toISOString(),
  };
  db.users.push(user);
  saveDB();
  res.json({
    user: {
      id: user.id,
      name: user.name,
      username: user.username,
      role: user.role,
      banned: user.banned,
      createdAt: user.createdAt,
    },
  });
});

app.patch('/api/admin/users/:id', adminRequired, (req, res) => {
  const user = db.users.find((u) => u.id === req.params.id);
  if (!user) {
    res.status(404).json({ error: 'کاربر یافت نشد.' });
    return;
  }
  const body = req.body as {
    banned?: boolean;
    name?: string;
    role?: string;
    password?: string;
  };
  if (typeof body.banned === 'boolean') user.banned = body.banned;
  if (body.name) user.name = body.name.trim();
  if (body.role === 'student' || body.role === 'teacher') user.role = body.role;
  if (body.password && body.password.length >= 4) {
    user.passwordHash = hashPassword(body.password);
  }
  saveDB();

  if (user.banned) {
    for (const [, room] of liveRooms.entries()) {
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
  const idx = db.users.findIndex((u) => u.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'کاربر یافت نشد.' });
    return;
  }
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
  const cls = db.classes.find((c) => c.code === req.params.code);
  if (!cls) {
    res.status(404).json({ error: 'کلاس یافت نشد.' });
    return;
  }
  const body = req.body as {
    active?: boolean;
    unbanUserId?: string;
    clearAllBans?: boolean;
  };
  if (typeof body.active === 'boolean') {
    cls.active = body.active;
    if (!cls.active) {
      io.to(cls.code).emit('room:kicked', { reason: 'این کلاس توسط مدیر غیرفعال شد.' });
    }
  }
  if (body.unbanUserId) {
    cls.bannedUserIds = cls.bannedUserIds.filter((id) => id !== body.unbanUserId);
  }
  if (body.clearAllBans) {
    cls.bannedUserIds = [];
  }
  saveDB();
  res.json({ cls });
});

// ------------------ Socket.IO & WebRTC Signaling ------------------
io.use((socket: AuthedSocket, next) => {
  const authToken = typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token : null;
  const cookies = parseCookies(socket.handshake.headers.cookie);
  const token = authToken || cookies[SESSION_COOKIE] || null;
  if (!token) {
    next(new Error('Unauthorized'));
    return;
  }
  const sess = sessions.get(token);
  if (!sess) {
    next(new Error('Unauthorized'));
    return;
  }
  socket.user = sess;
  next();
});

function broadcastParticipants(code: string) {
  const room = liveRooms.get(code);
  const cls = db.classes.find((c) => c.code === code);
  if (!room || !cls) return;

  const list = Array.from(room.participants.values()).map((p) => ({
    ...p,
    micAllowed: p.role === 'teacher' || cls.micAllowedUserIds.includes(p.userId),
    chatMuted: cls.mutedChatUserIds.includes(p.userId),
  }));

  io.to(code).emit('room:participants', {
    participants: list,
    chatLockedAll: cls.chatLockedAll,
    micAllowedUserIds: cls.micAllowedUserIds,
    mutedChatUserIds: cls.mutedChatUserIds,
  });
}

io.on('connection', (socket: AuthedSocket) => {
  function isRoomHost(code: string | null | undefined): boolean {
    if (!code || !socket.user) return false;
    const cls = db.classes.find((c) => c.code === code);
    if (!cls) return false;
    return socket.user.role === 'admin' || cls.teacherId === socket.user.userId;
  }

  socket.on('room:join', ({ code }: { code: string }) => {
    if (!socket.user) return;
    const cls = db.classes.find((c) => c.code === code);
    if (!cls || !cls.active) {
      socket.emit('room:kicked', { reason: 'کلاس در دسترس نیست.' });
      return;
    }
    if (cls.bannedUserIds.includes(socket.user.userId)) {
      socket.emit('room:kicked', { reason: 'شما از این کلاس بن شده‌اید.' });
      return;
    }

    if (socket.currentRoom) {
      const prevRoom = liveRooms.get(socket.currentRoom);
      if (prevRoom) {
        prevRoom.participants.delete(socket.id);
        socket.to(socket.currentRoom).emit('webrtc:peer-left', { socketId: socket.id });
        broadcastParticipants(socket.currentRoom);
      }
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
      camOn: false,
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
        files: cls.files,
      },
      isHost,
      stage: room.stage,
      wbBackgrounds: room.wbBackgrounds,
      strokes: room.strokes,
      chat: room.chat,
      poll: room.poll,
    });

    broadcastParticipants(code);
  });

  socket.on('room:raise-hand', ({ raised }: { raised: boolean }) => {
    const code = socket.currentRoom;
    if (!code) return;
    const room = liveRooms.get(code);
    if (!room) return;
    const p = room.participants.get(socket.id);
    if (!p) return;
    p.handRaised = Boolean(raised);
    broadcastParticipants(code);
  });

  socket.on('room:clear-hands', () => {
    const code = socket.currentRoom;
    if (!code || !isRoomHost(code)) return;
    const room = liveRooms.get(code);
    if (!room) return;
    for (const p of room.participants.values()) {
      p.handRaised = false;
    }
    broadcastParticipants(code);
  });

  socket.on('room:mute-all-mics', () => {
    const code = socket.currentRoom;
    if (!code || !isRoomHost(code)) return;
    const cls = db.classes.find((c) => c.code === code);
    const room = liveRooms.get(code);
    if (!cls || !room) return;
    cls.micAllowedUserIds = [];
    for (const [sid, p] of room.participants.entries()) {
      if (p.role !== 'teacher') {
        p.micOn = false;
        io.to(sid).emit('room:force-mute-mic');
      }
    }
    saveDB();
    broadcastParticipants(code);
  });

  socket.on(
    'room:toggle-mic-permission',
    ({ targetUserId, allowed }: { targetUserId: string; allowed: boolean }) => {
      const code = socket.currentRoom;
      if (!code || !isRoomHost(code)) return;
      const cls = db.classes.find((c) => c.code === code);
      const room = liveRooms.get(code);
      if (!cls || !room) return;

      if (allowed) {
        if (!cls.micAllowedUserIds.includes(targetUserId)) {
          cls.micAllowedUserIds.push(targetUserId);
        }
      } else {
        cls.micAllowedUserIds = cls.micAllowedUserIds.filter((id) => id !== targetUserId);
        for (const [sid, p] of room.participants.entries()) {
          if (p.userId === targetUserId) {
            p.micOn = false;
            io.to(sid).emit('room:force-mute-mic');
          }
        }
      }
      saveDB();
      broadcastParticipants(code);
    }
  );

  socket.on('room:toggle-chat-all', ({ locked }: { locked: boolean }) => {
    const code = socket.currentRoom;
    if (!code || !isRoomHost(code)) return;
    const cls = db.classes.find((c) => c.code === code);
    if (!cls) return;
    cls.chatLockedAll = Boolean(locked);
    saveDB();
    broadcastParticipants(code);
  });

  socket.on(
    'room:toggle-chat-user',
    ({ targetUserId, muted }: { targetUserId: string; muted: boolean }) => {
      const code = socket.currentRoom;
      if (!code || !isRoomHost(code)) return;
      const cls = db.classes.find((c) => c.code === code);
      if (!cls) return;
      if (muted) {
        if (!cls.mutedChatUserIds.includes(targetUserId)) {
          cls.mutedChatUserIds.push(targetUserId);
        }
      } else {
        cls.mutedChatUserIds = cls.mutedChatUserIds.filter((id) => id !== targetUserId);
      }
      saveDB();
      broadcastParticipants(code);
    }
  );

  socket.on('room:ban-user', ({ targetUserId }: { targetUserId: string }) => {
    const code = socket.currentRoom;
    if (!code || !isRoomHost(code)) return;
    const cls = db.classes.find((c) => c.code === code);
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

  socket.on('room:chat', ({ text }: { text: string }) => {
    const code = socket.currentRoom;
    if (!code || !socket.user) return;
    const cls = db.classes.find((c) => c.code === code);
    const room = liveRooms.get(code);
    if (!cls || !room || !text || !text.trim()) return;

    const host = isRoomHost(code);
    if (!host && (cls.chatLockedAll || cls.mutedChatUserIds.includes(socket.user.userId))) {
      return;
    }

    const msg: ChatMessage = {
      id: crypto.randomUUID(),
      userId: socket.user.userId,
      name: socket.user.name,
      role: host ? 'teacher' : 'student',
      text: text.trim().slice(0, 600),
      time: new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' }),
    };
    room.chat.push(msg);
    if (room.chat.length > 200) room.chat.shift();
    io.to(code).emit('room:chat', msg);
  });

  socket.on('room:reaction', ({ emoji }: { emoji: string }) => {
    const code = socket.currentRoom;
    if (!code || !socket.user) return;
    const allowedEmojis = new Set(['👏', '👍', '❓', '💡', '🎉', '❤️']);
    if (!allowedEmojis.has(emoji)) return;
    io.to(code).emit('room:reaction', {
      id: crypto.randomUUID(),
      emoji,
      senderName: socket.user.name,
    });
  });

  socket.on('room:stage-change', (stage: Partial<StageState>) => {
    const code = socket.currentRoom;
    if (!code || !isRoomHost(code)) return;
    const room = liveRooms.get(code);
    if (!room) return;
    room.stage = { ...room.stage, ...stage };
    if (room.stage.wbPage > room.stage.wbTotalPages) {
      room.stage.wbTotalPages = room.stage.wbPage;
    }
    io.to(code).emit('room:stage-change', room.stage);
  });

  // ------------------ Whiteboard Sync ------------------
  socket.on('wb:stroke', ({ contextKey, stroke }: { contextKey: string; stroke: WbStroke }) => {
    const code = socket.currentRoom;
    if (!code || !isRoomHost(code)) return;
    const room = liveRooms.get(code);
    if (!room) return;
    if (!room.strokes[contextKey]) room.strokes[contextKey] = [];
    // Idempotency guard
    if (room.strokes[contextKey].some((s) => s.id === stroke.id)) return;
    room.strokes[contextKey].push(stroke);
    room.redoStacks[contextKey] = [];
    socket.to(code).emit('wb:stroke', { contextKey, stroke });
  });

  socket.on('wb:update-stroke', ({ contextKey, stroke }: { contextKey: string; stroke: WbStroke }) => {
    const code = socket.currentRoom;
    if (!code || !isRoomHost(code)) return;
    const room = liveRooms.get(code);
    if (!room || !room.strokes[contextKey]) return;
    const idx = room.strokes[contextKey].findIndex((s) => s.id === stroke.id);
    if (idx !== -1) {
      room.strokes[contextKey][idx] = stroke;
      socket.to(code).emit('wb:sync-context', { contextKey, strokes: room.strokes[contextKey] });
    }
  });

  socket.on('wb:delete-stroke', ({ contextKey, strokeId }: { contextKey: string; strokeId: string }) => {
    const code = socket.currentRoom;
    if (!code || !isRoomHost(code)) return;
    const room = liveRooms.get(code);
    if (!room || !room.strokes[contextKey]) return;
    const idx = room.strokes[contextKey].findIndex((s) => s.id === strokeId);
    if (idx !== -1) {
      const [removed] = room.strokes[contextKey].splice(idx, 1);
      if (!room.redoStacks[contextKey]) room.redoStacks[contextKey] = [];
      room.redoStacks[contextKey].push(removed);
      io.to(code).emit('wb:sync-context', { contextKey, strokes: room.strokes[contextKey] });
    }
  });

  socket.on('wb:undo', ({ contextKey }: { contextKey: string }) => {
    const code = socket.currentRoom;
    if (!code || !isRoomHost(code)) return;
    const room = liveRooms.get(code);
    if (!room || !room.strokes[contextKey]?.length) return;
    const last = room.strokes[contextKey].pop()!;
    if (!room.redoStacks[contextKey]) room.redoStacks[contextKey] = [];
    room.redoStacks[contextKey].push(last);
    io.to(code).emit('wb:sync-context', { contextKey, strokes: room.strokes[contextKey] });
  });

  socket.on('wb:redo', ({ contextKey }: { contextKey: string }) => {
    const code = socket.currentRoom;
    if (!code || !isRoomHost(code)) return;
    const room = liveRooms.get(code);
    if (!room || !room.redoStacks[contextKey]?.length) return;
    const item = room.redoStacks[contextKey].pop()!;
    if (!room.strokes[contextKey]) room.strokes[contextKey] = [];
    room.strokes[contextKey].push(item);
    io.to(code).emit('wb:sync-context', { contextKey, strokes: room.strokes[contextKey] });
  });

  socket.on('wb:clear', ({ contextKey }: { contextKey: string }) => {
    const code = socket.currentRoom;
    if (!code || !isRoomHost(code)) return;
    const room = liveRooms.get(code);
    if (!room) return;
    room.strokes[contextKey] = [];
    room.redoStacks[contextKey] = [];
    io.to(code).emit('wb:sync-context', { contextKey, strokes: [] });
  });

  socket.on('wb:bg', ({ contextKey, bgType }: { contextKey?: string; bgType: WbBgType }) => {
    const code = socket.currentRoom;
    if (!code || !isRoomHost(code)) return;
    const room = liveRooms.get(code);
    if (!room) return;
    const key = contextKey || `wb-${room.stage.wbPage}`;
    room.wbBackgrounds[key] = bgType;
    io.to(code).emit('wb:bg', { contextKey: key, bgType });
  });

  socket.on('wb:laser', (payload: { x: number; y: number; active: boolean }) => {
    const code = socket.currentRoom;
    if (!code || !isRoomHost(code)) return;
    socket.to(code).emit('wb:laser', payload);
  });

  socket.on('wb:spotlight', (payload: { x: number; y: number; active: boolean; radius?: number }) => {
    const code = socket.currentRoom;
    if (!code || !isRoomHost(code)) return;
    socket.to(code).emit('wb:spotlight', payload);
  });

  // ------------------ Live Polls ------------------
  socket.on('poll:create', ({ question, options }: { question: string; options: string[] }) => {
    const code = socket.currentRoom;
    if (!code || !isRoomHost(code)) return;
    const room = liveRooms.get(code);
    if (!room || !question?.trim() || !Array.isArray(options) || options.length < 2) return;

    const cleanOptions = options
      .map((o) => o.trim())
      .filter(Boolean)
      .slice(0, 5)
      .map((label) => ({ id: crypto.randomUUID(), label, votes: 0 }));

    if (cleanOptions.length < 2) return;

    room.poll = {
      id: crypto.randomUUID(),
      question: question.trim().slice(0, 220),
      options: cleanOptions,
      active: true,
      votedUserIds: [],
      createdAt: new Date().toISOString(),
    };
    io.to(code).emit('poll:update', room.poll);
  });

  socket.on('poll:vote', ({ pollId, optionId }: { pollId: string; optionId: string }) => {
    const code = socket.currentRoom;
    if (!code || !socket.user) return;
    const room = liveRooms.get(code);
    if (!room || !room.poll || !room.poll.active || room.poll.id !== pollId) return;
    if (room.poll.votedUserIds.includes(socket.user.userId)) return;

    const opt = room.poll.options.find((o) => o.id === optionId);
    if (!opt) return;
    opt.votes += 1;
    room.poll.votedUserIds.push(socket.user.userId);
    io.to(code).emit('poll:update', room.poll);
  });

  socket.on('poll:close', () => {
    const code = socket.currentRoom;
    if (!code || !isRoomHost(code)) return;
    const room = liveRooms.get(code);
    if (!room || !room.poll) return;
    room.poll.active = false;
    io.to(code).emit('poll:update', room.poll);
  });

  socket.on('poll:clear', () => {
    const code = socket.currentRoom;
    if (!code || !isRoomHost(code)) return;
    const room = liveRooms.get(code);
    if (!room) return;
    room.poll = null;
    io.to(code).emit('poll:update', null);
  });

  // ------------------ Media & WebRTC ------------------
  socket.on('media:status', ({ micOn, camOn }: { micOn: boolean; camOn: boolean }) => {
    const code = socket.currentRoom;
    if (!code || !socket.user) return;
    const room = liveRooms.get(code);
    const cls = db.classes.find((c) => c.code === code);
    if (!room || !cls) return;
    const p = room.participants.get(socket.id);
    if (!p) return;

    const host = isRoomHost(code);
    const canMic = host || cls.micAllowedUserIds.includes(socket.user.userId);
    p.micOn = canMic ? Boolean(micOn) : false;
    p.camOn = host ? Boolean(camOn) : false;
    broadcastParticipants(code);
  });

  socket.on('webrtc:signal', ({ targetSocketId, data }: { targetSocketId: string; data: unknown }) => {
    if (!socket.user) return;
    io.to(targetSocketId).emit('webrtc:signal', {
      fromSocketId: socket.id,
      userId: socket.user.userId,
      name: socket.user.name,
      role: socket.user.role,
      data,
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

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running at http://localhost:${PORT}`);
  });
}

startServer();
