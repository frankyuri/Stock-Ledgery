import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AuthField, AuthNotice, AuthShell } from '@/components/auth/AuthShell';
import { useAuthStore } from '@/store/useAuthStore';
import { useStockStore } from '@/store/useStockStore';

export function Register() {
  const register = useAuthStore((s) => s.register);
  const hasOwnRecords = useStockStore((s) => !s.isDemo && s.transactions.length > 0);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const fromLine = params.get('line') === 'new';

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (password !== confirm) return setError('兩次輸入的密碼不一樣');
    setError(null);
    setSubmitting(true);
    try {
      await register(
        email.trim(),
        password,
        name.trim(),
        fromLine ? { linkLine: true } : undefined,
      );
      navigate('/', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : '註冊失敗，請再試一次');
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="註冊"
      subtitle={
        hasOwnRecords ? '這台裝置上已經記的帳會一起存到新帳號。' : '帳本會存到雲端，換裝置也看得到。'
      }
      footer={
        <p>
          已經有帳號？
          <Link
            to={fromLine ? '/login?line=link' : '/login'}
            className="font-semibold text-brand hover:underline"
          >
            {fromLine ? '登入並綁定 LINE' : '登入'}
          </Link>
        </p>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4">
        {fromLine && (
          <AuthNotice tone="info">
            LINE 已授權。這是第一次使用，設定 Email 與密碼後就完成綁定。
          </AuthNotice>
        )}
        <AuthField
          label="名稱"
          autoComplete="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <AuthField
          label="Email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <AuthField
          label="密碼（至少 6 個字）"
          type="password"
          minLength={6}
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <AuthField
          label="再輸入一次密碼"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
        {error && <AuthNotice tone="error">{error}</AuthNotice>}
        <button type="submit" disabled={submitting} className="btn btn-primary w-full py-2.5">
          {submitting ? '建立中…' : '建立帳號'}
        </button>
      </form>
    </AuthShell>
  );
}
