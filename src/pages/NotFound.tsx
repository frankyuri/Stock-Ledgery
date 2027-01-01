import { Link } from 'react-router-dom';

export function NotFound() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center text-center">
      <h1 className="page-title">找不到這個頁面</h1>
      <p className="page-hint">網址可能打錯了，或頁面已經移走。要找股票請用上方搜尋。</p>
      <Link to="/" className="btn btn-primary mt-6">
        回到大盤
      </Link>
    </div>
  );
}
