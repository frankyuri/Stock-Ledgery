import { Link } from 'react-router-dom';
import { AuthShell } from '@/components/auth/AuthShell';

export function CloudUnavailable() {
  return (
    <AuthShell title="這個網站沒有帳號功能">
      <p className="text-sm text-slate-600 dark:text-zinc-300">
        帳本存在你的瀏覽器裡，不需要登入。要換裝置時，到「設定與備份」下載備份檔，再到另一台裝置還原。
      </p>
      <Link to="/settings/data" className="btn btn-primary mt-5 w-full">
        前往設定與備份
      </Link>
    </AuthShell>
  );
}
