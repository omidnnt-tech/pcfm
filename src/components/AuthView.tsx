import { useState, useEffect } from 'react';
import type { FormEvent } from 'react';
import { GraduationCap, ShieldCheck, Lock, UserCheck, Settings } from 'lucide-react';
import { apiFetch, setAuthToken } from '../utils/api';
import type { AuthUser } from '../types';

interface AuthViewProps {
  onSuccess: (user: AuthUser) => void;
  notify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

export function AuthView({ onSuccess, notify }: AuthViewProps) {
  const [studentTab, setStudentTab] = useState<'login' | 'register'>('login');
  const [teacherTab, setTeacherTab] = useState<'login' | 'register'>('login');
  const [loading, setLoading] = useState(false);

  // Student form states
  const [sUser, setSUser] = useState('');
  const [sPass, setSPass] = useState('');
  const [sRegName, setSRegName] = useState('');
  const [sRegUser, setSRegUser] = useState('');
  const [sRegPass, setSRegPass] = useState('');

  // Teacher form states
  const [tUser, setTUser] = useState('');
  const [tPass, setTPass] = useState('');
  const [tRegName, setTRegName] = useState('');
  const [tRegUser, setTRegUser] = useState('');
  const [tRegPass, setTRegPass] = useState('');
  const [tRegCode, setTRegCode] = useState('');

  // Admin modal states
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [adminNeedsSetup, setAdminNeedsSetup] = useState(false);
  const [adminPassword, setAdminPassword] = useState('');
  const [adminInviteInput, setAdminInviteInput] = useState('');

  useEffect(() => {
    if (!adminModalOpen) return;
    apiFetch<{ needsSetup: boolean }>('/api/auth/admin-status')
      .then((res) => setAdminNeedsSetup(res.needsSetup))
      .catch(() => setAdminNeedsSetup(false));
  }, [adminModalOpen]);

  async function submitAuth(url: string, body: Record<string, string>) {
    setLoading(true);
    try {
      const data = await apiFetch<{ token: string; user: AuthUser }>(url, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setAuthToken(data.token);
      notify(`خوش آمدید ${data.user.name}`, 'success');
      onSuccess(data.user);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ورود', 'error');
    } finally {
      setLoading(false);
    }
  }

  async function handleAdminSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const endpoint = adminNeedsSetup ? '/api/auth/admin-setup' : '/api/auth/admin-login';
      const payload = adminNeedsSetup
        ? { password: adminPassword, teacherInviteCode: adminInviteInput }
        : { password: adminPassword };

      const data = await apiFetch<{ token: string; user: AuthUser }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAuthToken(data.token);
      setAdminModalOpen(false);
      setAdminPassword('');
      setAdminInviteInput('');
      notify(adminNeedsSetup ? 'پنل مدیر کل راه‌اندازی شد' : 'ورود مدیر انجام شد', 'success');
      onSuccess(data.user);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در احراز هویت مدیر', 'error');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#0b1120] text-slate-100 flex flex-col justify-center py-10 px-4">
      <div className="max-w-5xl w-full mx-auto">
        <header className="text-center mb-10">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-slate-900 border border-slate-800 text-teal-400 mb-4 shadow-lg">
            <GraduationCap className="w-7 h-7" />
          </div>
          <h1 className="text-3xl md:text-4xl font-extrabold tracking-tight text-white mb-2">
            سامانه کلاس آنلاین هوشمند
          </h1>
          <p className="text-slate-400 text-sm md:text-base max-w-xl mx-auto">
            آموزش تعاملی با تخته سفید بردباری، حاشیه‌نویسی فایل‌ها، نظرسنجی زنده و ارتباط صوتی و تصویری
          </p>
        </header>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Student Card */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-6 shadow-xl">
            <div className="flex items-center justify-between mb-5">
              <div>
                <div className="text-xs font-medium text-sky-400 mb-1">پنل فراگیران</div>
                <h2 className="text-lg font-bold text-white">ورود و ثبت‌نام دانش‌آموز</h2>
              </div>
              <UserCheck className="w-5 h-5 text-sky-400" />
            </div>

            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-950 rounded-xl border border-slate-800 mb-5">
              <button
                type="button"
                onClick={() => setStudentTab('login')}
                className={`py-2 px-3 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
                  studentTab === 'login' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                ورود دانش‌آموز
              </button>
              <button
                type="button"
                onClick={() => setStudentTab('register')}
                className={`py-2 px-3 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
                  studentTab === 'register' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                ثبت‌نام دانش‌آموز
              </button>
            </div>

            {studentTab === 'login' ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  submitAuth('/api/auth/login', { username: sUser, password: sPass, role: 'student' });
                }}
                className="flex flex-col gap-3.5"
              >
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">نام کاربری</label>
                  <input
                    type="text"
                    required
                    value={sUser}
                    onChange={(e) => setSUser(e.target.value)}
                    placeholder="مثال: ali123"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-sky-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">رمز عبور</label>
                  <input
                    type="password"
                    required
                    value={sPass}
                    onChange={(e) => setSPass(e.target.value)}
                    placeholder="••••••"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-sky-500"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full mt-2 py-2.5 px-4 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white font-semibold text-sm transition-colors"
                >
                  ورود به پنل دانش‌آموز
                </button>
              </form>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  submitAuth('/api/auth/register', {
                    name: sRegName,
                    username: sRegUser,
                    password: sRegPass,
                    role: 'student',
                  });
                }}
                className="flex flex-col gap-3.5"
              >
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">نام و نام خانوادگی</label>
                  <input
                    type="text"
                    required
                    value={sRegName}
                    onChange={(e) => setSRegName(e.target.value)}
                    placeholder="مثال: علی رضایی"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-sky-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">نام کاربری</label>
                  <input
                    type="text"
                    required
                    value={sRegUser}
                    onChange={(e) => setSRegUser(e.target.value)}
                    placeholder="فقط حروف انگلیسی و عدد"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-sky-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">رمز عبور</label>
                  <input
                    type="password"
                    required
                    minLength={4}
                    value={sRegPass}
                    onChange={(e) => setSRegPass(e.target.value)}
                    placeholder="حداقل ۴ کاراکتر"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-sky-500"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full mt-2 py-2.5 px-4 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white font-semibold text-sm transition-colors"
                >
                  ساخت حساب دانش‌آموز
                </button>
              </form>
            )}
          </div>

          {/* Teacher Card */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-6 shadow-xl">
            <div className="flex items-center justify-between mb-5">
              <div>
                <div className="text-xs font-medium text-teal-400 mb-1">پنل اساتید و مدرسان</div>
                <h2 className="text-lg font-bold text-white">ورود و ثبت‌نام معلم</h2>
              </div>
              <ShieldCheck className="w-5 h-5 text-teal-400" />
            </div>

            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-950 rounded-xl border border-slate-800 mb-5">
              <button
                type="button"
                onClick={() => setTeacherTab('login')}
                className={`py-2 px-3 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
                  teacherTab === 'login' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                ورود معلم
              </button>
              <button
                type="button"
                onClick={() => setTeacherTab('register')}
                className={`py-2 px-3 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
                  teacherTab === 'register' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                ثبت‌نام معلم
              </button>
            </div>

            {teacherTab === 'login' ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  submitAuth('/api/auth/login', { username: tUser, password: tPass, role: 'teacher' });
                }}
                className="flex flex-col gap-3.5"
              >
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">نام کاربری معلم</label>
                  <input
                    type="text"
                    required
                    value={tUser}
                    onChange={(e) => setTUser(e.target.value)}
                    placeholder="نام کاربری معلم"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-teal-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">رمز عبور</label>
                  <input
                    type="password"
                    required
                    value={tPass}
                    onChange={(e) => setTPass(e.target.value)}
                    placeholder="••••••"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-teal-500"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full mt-2 py-2.5 px-4 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-60 text-white font-semibold text-sm transition-colors"
                >
                  ورود به پنل معلم
                </button>
              </form>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  submitAuth('/api/auth/register', {
                    name: tRegName,
                    username: tRegUser,
                    password: tRegPass,
                    teacherCode: tRegCode,
                    role: 'teacher',
                  });
                }}
                className="flex flex-col gap-3"
              >
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">نام و نام خانوادگی معلم</label>
                  <input
                    type="text"
                    required
                    value={tRegName}
                    onChange={(e) => setTRegName(e.target.value)}
                    placeholder="مثال: استاد محمدی"
                    className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-teal-500"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">نام کاربری</label>
                    <input
                      type="text"
                      required
                      value={tRegUser}
                      onChange={(e) => setTRegUser(e.target.value)}
                      placeholder="نام کاربری یکتا"
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-teal-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">رمز عبور</label>
                    <input
                      type="password"
                      required
                      minLength={4}
                      value={tRegPass}
                      onChange={(e) => setTRegPass(e.target.value)}
                      placeholder="حداقل ۴ کاراکتر"
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-teal-500"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    کد دعوت مدیریت (فقط مخصوص اساتید)
                  </label>
                  <input
                    type="password"
                    required
                    value={tRegCode}
                    onChange={(e) => setTRegCode(e.target.value)}
                    placeholder="کد دریافتی از مدیر سایت"
                    className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-teal-500"
                  />
                  <p className="text-xs text-slate-400 mt-1.5 flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                    <span>ثبت‌نام معلم‌ها فقط با کد دعوت مدیر کل امکان‌پذیر است.</span>
                  </p>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full mt-1 py-2.5 px-4 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-60 text-white font-semibold text-sm transition-colors"
                >
                  ثبت‌نام به عنوان معلم
                </button>
              </form>
            )}
          </div>
        </div>

        <div className="mt-8 text-center">
          <button
            type="button"
            onClick={() => setAdminModalOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 border border-slate-800 hover:bg-slate-800 text-slate-300 text-sm font-medium transition-colors"
          >
            <Settings className="w-4 h-4" />
            <span>ورود به پنل مدیر کل</span>
          </button>
        </div>
      </div>

      {/* Admin Login / First-Run Setup Modal */}
      {adminModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-white mb-1.5">
              {adminNeedsSetup ? 'راه‌اندازی اولیه پنل مدیر کل' : 'ورود به پنل مدیریت کل'}
            </h3>
            <p className="text-xs text-slate-400 mb-5 leading-relaxed">
              {adminNeedsSetup
                ? 'هنوز رمز مدیریتی تنظیم نشده است. یک رمز مطمئن (حداقل ۶ کاراکتر) برای پنل مدیریت تعیین کنید.'
                : 'برای مدیریت کاربران، کلاس‌ها و مشاهده کد دعوت معلم وارد شوید.'}
            </p>
            <form onSubmit={handleAdminSubmit} className="flex flex-col gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  {adminNeedsSetup ? 'تعیین رمز عبور مدیر (حداقل ۶ کاراکتر)' : 'رمز عبور مدیر'}
                </label>
                <input
                  type="password"
                  required
                  minLength={adminNeedsSetup ? 6 : 1}
                  autoFocus
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-teal-500"
                />
              </div>
              {adminNeedsSetup && (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    کد دعوت معلم‌ها (اختیاری)
                  </label>
                  <input
                    type="text"
                    value={adminInviteInput}
                    onChange={(e) => setAdminInviteInput(e.target.value)}
                    placeholder="مثلاً TCH-2026 (در صورت خالی ماندن خودکار ساخته می‌شود)"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-teal-500"
                  />
                </div>
              )}
              <div className="flex items-center justify-end gap-2.5 mt-2">
                <button
                  type="button"
                  onClick={() => setAdminModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm font-medium"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-sm font-semibold"
                >
                  {adminNeedsSetup ? 'ثبت و ورود به پنل' : 'ورود'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
