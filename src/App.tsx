import { useState, useEffect, useCallback } from 'react';
import { apiFetch, setAuthToken } from './utils/api';
import { AuthView } from './components/AuthView';
import { DashboardView } from './components/DashboardView';
import { AdminView } from './components/AdminView';
import { ClassroomView } from './components/ClassroomView';
import { ModalDialog, ToastStack } from './components/ModalDialog';
import type { DialogRequest, ToastItem } from './components/ModalDialog';
import type { AuthUser } from './types';

export default function App() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activeClassCode, setActiveClassCode] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [dialog, setDialog] = useState<DialogRequest | null>(null);

  const notify = useCallback((message: string, type: 'info' | 'success' | 'error' = 'info') => {
    const id = crypto.randomUUID();
    setToasts((prev) => [...prev, { id, message, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const askConfirm = useCallback((title: string, message: string, danger = false) => {
    return new Promise<boolean>((resolve) => {
      setDialog({
        kind: 'confirm',
        title,
        message,
        danger,
        confirmLabel: danger ? 'تایید و ادامه' : 'تایید',
        resolve: (val) => resolve(Boolean(val)),
      });
    });
  }, []);

  const askPrompt = useCallback(
    (title: string, message: string, inputType: 'text' | 'password' = 'text') => {
      return new Promise<string | null>((resolve) => {
        setDialog({
          kind: 'prompt',
          title,
          message,
          inputType,
          resolve: (val) => resolve(typeof val === 'string' ? val : null),
        });
      });
    },
    []
  );

  useEffect(() => {
    apiFetch<{ token: string | null; user: AuthUser }>('/api/auth/me')
      .then((res) => {
        if (res.token) setAuthToken(res.token);
        setUser(res.user);
      })
      .catch(() => {
        setUser(null);
      })
      .finally(() => setBooting(false));
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthToken(null);
    setActiveClassCode(null);
    setUser(null);
  }, []);

  if (booting) {
    return (
      <div className="min-h-screen bg-[#0b1120] text-slate-300 flex items-center justify-center text-sm">
        در حال بارگذاری سامانه...
      </div>
    );
  }

  return (
    <>
      {!user ? (
        <AuthView onSuccess={(u) => setUser(u)} notify={notify} />
      ) : activeClassCode ? (
        <ClassroomView
          code={activeClassCode}
          user={user}
          onExit={() => setActiveClassCode(null)}
          notify={notify}
          askConfirm={askConfirm}
        />
      ) : user.role === 'admin' ? (
        <AdminView
          onEnterClassroom={(code) => setActiveClassCode(code)}
          onLogout={handleLogout}
          notify={notify}
          askConfirm={askConfirm}
          askPrompt={askPrompt}
        />
      ) : (
        <DashboardView
          user={user}
          onEnterClassroom={(code) => setActiveClassCode(code)}
          onLogout={handleLogout}
          notify={notify}
          askConfirm={askConfirm}
        />
      )}

      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
      <ModalDialog dialog={dialog} onClose={() => setDialog(null)} />
    </>
  );
}
