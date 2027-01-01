import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AuthField, AuthNotice, AuthShell } from '@/components/auth/AuthShell';
import { API_BASE_URL } from '@/services/api';
import { useAuthStore } from '@/store/useAuthStore';

const LINE_ERRORS: Record<string, string> = {
  not_configured: '伺服器還沒有設定 LINE 登入，請改用 Email。',
  auth_denied: '你取消了 LINE 授權，沒有登入。',
  state_expired: 'LINE 授權逾時，請再按一次「用 LINE 登入」。',
  token_exchange_failed: 'LINE 沒有回應，請稍後再試，或改用 Email。',
};

export function Login() {
  const login = useAuthStore((s) => s.login);
  const completeLineLogin = useAuthStore((s) => s.completeLineLogin);
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const redirectTo = (location.state as { from?: string } | null)?.from ?? '/';

  const lineReturned = params.get('line') === 'success';
  const linkLine = params.get('line') === 'link';
  const lineError = params.get('line_error');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(
    lineError ? (LINE_ERRORS[lineError] ?? '用 LINE 登入沒有成功，請再試一次。') : null,
  );
  const [submitting, setSubmitting] = useState(lineReturned);

  const started = useRef(false);
  useEffect(() => {
    if (!lineReturned || started.current) return;
    started.current = true;
    completeLineLogin()
      .then(() => navigate('/', { replace: true }))
      .catch(() => {
        setError('LINE 已授權，但登入狀態沒有建立，請再試一次或改用 Email。');
        setSubmitting(false);
      });
  }, [lineReturned, completeLineLogin, navigate]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email.trim(), password, linkLine ? { linkLine: true } : undefined);
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : '登入失敗，請再試一次');
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="登入"
      subtitle="登入後，帳本會存到雲端，換裝置也看得到。"
      footer={
        <p>
          還沒有帳號？
          <Link
            to={linkLine ? '/register?line=new' : '/register'}
            className="font-semibold text-brand hover:underline"
          >
            註冊
          </Link>
        </p>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4">
        {linkLine && <AuthNotice tone="info">登入後會把剛才授權的 LINE 綁到這個帳號。</AuthNotice>}
        <AuthField
          label="Email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <AuthField
          label="密碼"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error && <AuthNotice tone="error">{error}</AuthNotice>}
        <button type="submit" disabled={submitting} className="btn btn-primary w-full py-2.5">
          {submitting ? '登入中…' : '登入'}
        </button>
      </form>
      {!linkLine && (
        // 授權流程由後端導頁，不能用前端路由
        <a href={`${API_BASE_URL}/line/oauth/login`} className="btn mt-3 w-full py-2.5">
          <span aria-hidden className="h-2.5 w-2.5 rounded-full bg-[#06C755]" />用 LINE 登入
        </a>
      )}
    </AuthShell>
  );
}
