import { useState, useEffect, useCallback } from 'react';
import type { FormEvent } from 'react';
import { LogOut, Plus, Copy, Trash2, ArrowLeft, Video, KeyRound } from 'lucide-react';
import { apiFetch } from '../utils/api';
import type { AuthUser, TeacherClassRecord } from '../types';

interface DashboardViewProps {
  user: AuthUser;
  onEnterClassroom: (code: string) => void;
  onLogout: () => void;
  notify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  askConfirm: (title: string, message: string, danger?: boolean) => Promise<boolean>;
}

export function DashboardView({
  user,
  onEnterClassroom,
  onLogout,
  notify,
  askConfirm,
}: DashboardViewProps) {
  const [classes, setClasses] = useState<TeacherClassRecord[]>([]);
  const [newClassTitle, setNewClassTitle] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [loading, setLoading] = useState(false);

  const loadClasses = useCallback(async () => {
    if (user.role !== 'teacher') return;
    try {
      const data = await apiFetch<{ classes: TeacherClassRecord[] }>('/api/classes/my');
      setClasses(data.classes);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در بارگذاری کلاس‌ها', 'error');
    }
  }, [user.role, notify]);

  useEffect(() => {
    loadClasses();
  }, [loadClasses]);

  async function handleCreateClass(e: FormEvent) {
    e.preventDefault();
    if (!newClassTitle.trim()) return;
    setLoading(true);
    try {
      const data = await apiFetch<{ cls: TeacherClassRecord }>('/api/classes', {
        method: 'POST',
        body: JSON.stringify({ title: newClassTitle }),
      });
      setNewClassTitle('');
      notify(`کلاس ساخته شد · کد ۷ رقمی: ${data.cls.code}`, 'success');
      loadClasses();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ساخت کلاس', 'error');
    } finally {
      setLoading(false);
    }
  }

  async function handleJoinClass(e: FormEvent) {
    e.preventDefault();
    const code = joinCode.trim();
    if (!/^\d{7}$/.test(code)) {
      notify('کد کلاس باید دقیقاً ۷ رقم باشد.', 'error');
      return;
    }
    setLoading(true);
    try {
      await apiFetch('/api/classes/join', {
        method: 'POST',
        body: JSON.stringify({ code }),
      });
      onEnterClassroom(code);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'کلاس یافت نشد', 'error');
    } finally {
      setLoading(false);
    }
  }

  async function handleDeleteClass(cls: TeacherClassRecord) {
    const ok = await askConfirm(
      'حذف کلاس',
      `آیا از حذف کلاس «${cls.title}» با کد ${cls.code} اطمینان دارید؟`,
      true
    );
    if (!ok) return;
    try {
      await apiFetch(`/api/classes/${cls.code}`, { method: 'DELETE' });
      notify('کلاس با موفقیت حذف شد.', 'success');
      loadClasses();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در حذف کلاس', 'error');
    }
  }

  return (
    <div className="min-h-screen bg-[#0b1120] text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/90 px-6 py-4 flex items-center justify-between gap-8">
        <span className="text-lg font-bold text-white whitespace-nowrap shrink-0">
          کلاس آنلاین هوشمند
        </span>
        <div className="hidden sm:flex items-center gap-2 text-sm text-slate-400">
          <span className="text-slate-200 font-medium">{user.name}</span>
          <span aria-hidden="true">·</span>
          <span>{user.role === 'teacher' ? 'مدرس' : 'دانش‌آموز'}</span>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-rose-500/40 text-rose-300 hover:bg-rose-500/10 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
        >
          <LogOut className="w-4 h-4" />
          <span>خروج</span>
        </button>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-10">
        {user.role === 'student' ? (
          <div className="max-w-xl mx-auto bg-slate-900 border border-slate-800 rounded-2xl p-8 shadow-xl">
            <div className="flex items-center gap-3 mb-3">
              <KeyRound className="w-5 h-5 text-sky-400" />
              <h1 className="text-xl font-bold text-white">ورود به کلاس زنده</h1>
            </div>
            <p className="text-sm text-slate-400 mb-6">
              کد ۷ رقمی که استاد برای شما ارسال کرده است را وارد کنید.
            </p>
            <form onSubmit={handleJoinClass} className="flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                maxLength={7}
                pattern="\d{7}"
                required
                dir="ltr"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.replace(/\D/g, '').slice(0, 7))}
                placeholder="4829105"
                className="flex-1 px-4 py-3 rounded-xl bg-slate-950 border border-slate-800 text-center font-mono-num text-lg tracking-widest text-white focus:outline-none focus:border-sky-500"
              />
              <button
                type="submit"
                disabled={loading}
                className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-semibold text-sm transition-colors whitespace-nowrap"
              >
                <span>ورود به کلاس</span>
                <ArrowLeft className="w-4 h-4" />
              </button>
            </form>
          </div>
        ) : (
          <div className="flex flex-col gap-8">
            <section className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
              <h1 className="text-lg font-bold text-white mb-1">ساخت کلاس جدید</h1>
              <p className="text-xs text-slate-400 mb-4">
                بلافاصله پس از ساخت کلاس، یک کد ۷ رقمی اختصاصی برای ورود دانش‌آموزان ایجاد می‌شود.
              </p>
              <form onSubmit={handleCreateClass} className="flex flex-col sm:flex-row gap-3">
                <input
                  type="text"
                  required
                  value={newClassTitle}
                  onChange={(e) => setNewClassTitle(e.target.value)}
                  placeholder="عنوان کلاس (مثلاً: ریاضی نهم — مبحث معادلات)"
                  className="flex-1 px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:outline-none focus:border-teal-500"
                />
                <button
                  type="submit"
                  disabled={loading}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white font-semibold text-sm transition-colors whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>ساخت کلاس و دریافت کد</span>
                </button>
              </form>
            </section>

            <section>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-base font-bold text-white">کلاس‌های من</h2>
                <span className="text-xs text-slate-400 tabular-nums">{classes.length} کلاس</span>
              </div>

              {classes.length === 0 ? (
                <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-10 text-center text-sm text-slate-400">
                  هنوز کلاسی نساخته‌اید. اولین کلاس خود را از بخش بالا ایجاد کنید.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {classes.map((cls) => (
                    <div
                      key={cls.id}
                      className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between gap-4"
                    >
                      <div>
                        <h3 className="font-bold text-white text-base mb-1 truncate">{cls.title}</h3>
                        <div className="text-xs text-slate-400">
                          {cls.files.length} فایل بارگذاری‌شده · {cls.active ? 'فعال' : 'غیرفعال'}
                        </div>
                      </div>

                      <div className="bg-slate-950 border border-slate-800 rounded-xl py-2.5 px-4 flex items-center justify-between">
                        <span className="text-xs text-slate-400">کد ورود:</span>
                        <span className="font-mono-num text-lg font-bold tracking-widest text-teal-400">
                          {cls.code}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onEnterClassroom(cls.code)}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold transition-colors whitespace-nowrap"
                        >
                          <Video className="w-3.5 h-3.5" />
                          <span>ورود به کلاس</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(cls.code);
                            notify('کد ۷ رقمی کپی شد.', 'success');
                          }}
                          className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
                          title="کپی کد"
                        >
                          <Copy className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteClass(cls)}
                          className="p-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 transition-colors"
                          title="حذف کلاس"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
