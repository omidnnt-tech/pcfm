import { useState, useEffect, useCallback } from 'react';
import type { FormEvent } from 'react';
import { RefreshCw, LogOut, KeyRound, UserPlus, Search, Trash2, Ban, CheckCircle, Video } from 'lucide-react';
import { apiFetch } from '../utils/api';
import type { AdminClassItem, AdminUserItem } from '../types';

interface AdminViewProps {
  onEnterClassroom: (code: string) => void;
  onLogout: () => void;
  notify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  askConfirm: (title: string, message: string, danger?: boolean) => Promise<boolean>;
  askPrompt: (title: string, message: string, inputType?: 'text' | 'password') => Promise<string | null>;
}

export function AdminView({
  onEnterClassroom,
  onLogout,
  notify,
  askConfirm,
  askPrompt,
}: AdminViewProps) {
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [classes, setClasses] = useState<AdminClassItem[]>([]);
  const [inviteCode, setInviteCode] = useState('');
  const [search, setSearch] = useState('');

  // Create user form
  const [newName, setNewName] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<'teacher' | 'student'>('teacher');

  const loadOverview = useCallback(async () => {
    try {
      const data = await apiFetch<{
        users: AdminUserItem[];
        classes: AdminClassItem[];
        settings: { teacherInviteCode: string };
      }>('/api/admin/overview');
      setUsers(data.users);
      setClasses(data.classes);
      setInviteCode(data.settings.teacherInviteCode);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در دریافت اطلاعات', 'error');
    }
  }, [notify]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  async function saveInviteCode(e: FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/settings', {
        method: 'POST',
        body: JSON.stringify({ teacherInviteCode: inviteCode }),
      });
      notify('کد دعوت معلم ذخیره شد.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ذخیره کد', 'error');
    }
  }

  async function createUser(e: FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          name: newName,
          username: newUsername,
          password: newPassword,
          role: newRole,
        }),
      });
      setNewName('');
      setNewUsername('');
      setNewPassword('');
      notify('کاربر جدید ایجاد شد.', 'success');
      loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ساخت کاربر', 'error');
    }
  }

  const filteredUsers = users.filter(
    (u) =>
      u.name.toLowerCase().includes(search.toLowerCase()) ||
      u.username.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="min-h-screen bg-[#0b1120] text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/90 px-6 py-4 flex items-center justify-between gap-8">
        <span className="text-lg font-bold text-white whitespace-nowrap shrink-0">
          پنل مدیریت کل سامانه
        </span>
        <div className="flex items-center gap-3 text-xs text-slate-400 tabular-nums">
          <span>{users.length} کاربر</span>
          <span aria-hidden="true">·</span>
          <span>{classes.length} کلاس</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={loadOverview}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>بروزرسانی</span>
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-rose-500/40 text-rose-300 hover:bg-rose-500/10 text-xs font-semibold whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>خروج</span>
          </button>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-8 flex flex-col gap-6">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
            <div className="flex items-center gap-2 mb-2">
              <KeyRound className="w-4 h-4 text-teal-400" />
              <h2 className="text-base font-bold text-white">کد دعوت ثبت‌نام معلم</h2>
            </div>
            <p className="text-xs text-slate-400 mb-4">
              اساتید برای ثبت‌نام در سیستم به این کد نیاز دارند.
            </p>
            <form onSubmit={saveInviteCode} className="flex gap-2.5">
              <input
                type="text"
                required
                dir="ltr"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 font-mono-num text-sm text-teal-300 focus:outline-none focus:border-teal-500"
              />
              <button
                type="submit"
                className="px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold whitespace-nowrap"
              >
                ذخیره کد
              </button>
            </form>
          </section>

          <section className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
            <div className="flex items-center gap-2 mb-3">
              <UserPlus className="w-4 h-4 text-sky-400" />
              <h2 className="text-base font-bold text-white">ایجاد مستقیم کاربر</h2>
            </div>
            <form onSubmit={createUser} className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="نام و نام خانوادگی"
                className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-sky-500"
              />
              <input
                type="text"
                required
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                placeholder="نام کاربری"
                className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-sky-500"
              />
              <input
                type="password"
                required
                minLength={4}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="رمز عبور (حداقل ۴ کاراکتر)"
                className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-sky-500"
              />
              <div className="flex gap-2">
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as 'teacher' | 'student')}
                  className="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-sky-500"
                >
                  <option value="teacher">معلم</option>
                  <option value="student">دانش‌آموز</option>
                </select>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold whitespace-nowrap"
                >
                  ایجاد
                </button>
              </div>
            </form>
          </section>
        </div>

        {/* Users Table */}
        <section className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
            <h2 className="text-base font-bold text-white">کاربران سامانه ({filteredUsers.length})</h2>
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-500 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="جستجوی نام یا نام کاربری..."
                className="w-full pr-9 pl-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-teal-500"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-3 px-3 font-medium">نام</th>
                  <th className="py-3 px-3 font-medium">نام کاربری</th>
                  <th className="py-3 px-3 font-medium">نقش</th>
                  <th className="py-3 px-3 font-medium">وضعیت</th>
                  <th className="py-3 px-3 font-medium">عملیات</th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.map((u) => (
                  <tr key={u.id} className="border-b border-slate-800/60 hover:bg-slate-800/30">
                    <td className="py-3 px-3 font-medium text-white">{u.name}</td>
                    <td className="py-3 px-3 font-mono-num text-slate-300">{u.username}</td>
                    <td className="py-3 px-3 text-slate-300">
                      {u.role === 'teacher' ? 'معلم' : 'دانش‌آموز'}
                    </td>
                    <td className="py-3 px-3">
                      <span className={u.banned ? 'text-rose-400 font-medium' : 'text-emerald-400 font-medium'}>
                        {u.banned ? 'مسدود' : 'فعال'}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/admin/users/${u.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ banned: !u.banned }),
                            });
                            loadOverview();
                          }}
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 whitespace-nowrap"
                        >
                          {u.banned ? 'رفع مسدودیت' : 'مسدود'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const np = await askPrompt(
                              'تغییر رمز عبور',
                              `رمز جدید برای ${u.name} را وارد کنید (حداقل ۴ کاراکتر):`,
                              'password'
                            );
                            if (!np || np.length < 4) return;
                            await apiFetch(`/api/admin/users/${u.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ password: np }),
                            });
                            notify('رمز عبور تغییر یافت.', 'success');
                          }}
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 whitespace-nowrap"
                        >
                          تغییر رمز
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await askConfirm('حذف کاربر', `کاربر ${u.name} حذف شود؟`, true);
                            if (!ok) return;
                            await apiFetch(`/api/admin/users/${u.id}`, { method: 'DELETE' });
                            loadOverview();
                          }}
                          className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400"
                          title="حذف"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {filteredUsers.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-slate-500">
                      کاربری یافت نشد.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Classes Table */}
        <section className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
          <h2 className="text-base font-bold text-white mb-4">کلاس‌های سیستم ({classes.length})</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-3 px-3 font-medium">عنوان</th>
                  <th className="py-3 px-3 font-medium">کد ۷ رقمی</th>
                  <th className="py-3 px-3 font-medium">معلم</th>
                  <th className="py-3 px-3 font-medium">آنلاین</th>
                  <th className="py-3 px-3 font-medium">بن‌شده</th>
                  <th className="py-3 px-3 font-medium">وضعیت</th>
                  <th className="py-3 px-3 font-medium">عملیات</th>
                </tr>
              </thead>
              <tbody>
                {classes.map((c) => (
                  <tr key={c.id} className="border-b border-slate-800/60 hover:bg-slate-800/30">
                    <td className="py-3 px-3 font-medium text-white">{c.title}</td>
                    <td className="py-3 px-3 font-mono-num font-bold text-teal-400">{c.code}</td>
                    <td className="py-3 px-3 text-slate-300">{c.teacherName}</td>
                    <td className="py-3 px-3 tabular-nums text-slate-300">{c.onlineCount} نفر</td>
                    <td className="py-3 px-3 tabular-nums text-slate-300">{c.bannedUserIds.length} نفر</td>
                    <td className="py-3 px-3">
                      <span className={c.active ? 'text-emerald-400 font-medium' : 'text-rose-400 font-medium'}>
                        {c.active ? 'فعال' : 'غیرفعال'}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => onEnterClassroom(c.code)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-600/20 hover:bg-teal-600/30 text-teal-300 whitespace-nowrap"
                        >
                          <Video className="w-3 h-3" />
                          <span>ورود</span>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/admin/classes/${c.code}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ active: !c.active }),
                            });
                            loadOverview();
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 whitespace-nowrap"
                        >
                          {c.active ? <Ban className="w-3 h-3" /> : <CheckCircle className="w-3 h-3" />}
                          <span>{c.active ? 'غیرفعال' : 'فعال'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/admin/classes/${c.code}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ clearAllBans: true }),
                            });
                            notify('تمام بن‌های کلاس پاک شد.', 'success');
                            loadOverview();
                          }}
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 whitespace-nowrap"
                        >
                          بخشش بن‌ها
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await askConfirm('حذف کلاس', `کلاس «${c.title}» حذف شود؟`, true);
                            if (!ok) return;
                            await apiFetch(`/api/classes/${c.code}`, { method: 'DELETE' });
                            loadOverview();
                          }}
                          className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400"
                          title="حذف کلاس"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {classes.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-slate-500">
                      هنوز کلاسی ایجاد نشده است.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
