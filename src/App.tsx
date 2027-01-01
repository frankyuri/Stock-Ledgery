import { Suspense, useEffect, type ReactNode } from 'react';
import { Route, Routes } from 'react-router-dom';
import { AppLayout } from '@/components/layout/AppLayout';
import { RequireAuth } from '@/components/auth/RequireAuth';
import { CLOUD_ENABLED } from '@/lib/cloud';
import { lazyPage, lazyRetry, prefetchAllPages } from '@/lib/lazyPage';
import { Skeleton } from '@/components/ui/Skeleton';
import { useAuthStore } from '@/store/useAuthStore';

const Dashboard = lazyPage(
  '',
  () => import('@/pages/Dashboard').then((m) => ({ default: m.Dashboard })),
  'Dashboard',
);
const Overview = lazyPage(
  'overview',
  () => import('@/pages/Overview').then((m) => ({ default: m.Overview })),
  'Overview',
);
const Portfolio = lazyPage(
  'portfolio',
  () => import('@/pages/Portfolio').then((m) => ({ default: m.Portfolio })),
  'Portfolio',
);
const Dividends = lazyPage(
  'dividends',
  () => import('@/pages/Dividends').then((m) => ({ default: m.Dividends })),
  'Dividends',
);
const Analytics = lazyPage(
  'analytics',
  () => import('@/pages/Analytics').then((m) => ({ default: m.Analytics })),
  'Analytics',
);
const FireTracker = lazyPage(
  'fire',
  () => import('@/pages/FireTracker').then((m) => ({ default: m.FireTracker })),
  'FireTracker',
);
const Rebalance = lazyPage(
  'rebalance',
  () => import('@/pages/Rebalance').then((m) => ({ default: m.Rebalance })),
  'Rebalance',
);
const TaxCenter = lazyPage(
  'tax',
  () => import('@/pages/TaxCenter').then((m) => ({ default: m.TaxCenter })),
  'TaxCenter',
);
const StockDetail = lazyPage(
  'stock',
  () => import('@/pages/StockDetail').then((m) => ({ default: m.StockDetail })),
  'StockDetail',
);
const Transactions = lazyPage(
  'transactions',
  () => import('@/pages/Transactions').then((m) => ({ default: m.Transactions })),
  'Transactions',
);
const Assets = lazyPage(
  'assets',
  () => import('@/pages/Assets').then((m) => ({ default: m.Assets })),
  'Assets',
);
const LineSettings = lazyRetry(
  () => import('@/pages/LineSettings').then((m) => ({ default: m.LineSettings })),
  'LineSettings',
);
const DataSettings = lazyPage(
  'settings',
  () => import('@/pages/DataSettings').then((m) => ({ default: m.DataSettings })),
  'DataSettings',
);
const Login = lazyRetry(
  () => import('@/pages/Login').then((m) => ({ default: m.Login })),
  'Login',
);
const Register = lazyRetry(
  () => import('@/pages/Register').then((m) => ({ default: m.Register })),
  'Register',
);
const CloudUnavailable = lazyRetry(
  () => import('@/pages/CloudUnavailable').then((m) => ({ default: m.CloudUnavailable })),
  'CloudUnavailable',
);
const NotFound = lazyRetry(
  () => import('@/pages/NotFound').then((m) => ({ default: m.NotFound })),
  'NotFound',
);

function PageFallback() {
  return (
    <div className="space-y-4 py-8">
      <Skeleton className="h-10 w-48" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

function LazyPage({ children }: { children: ReactNode }) {
  return <Suspense fallback={<PageFallback />}>{children}</Suspense>;
}

export default function App() {
  useEffect(() => {
    if (CLOUD_ENABLED) void useAuthStore.getState().bootstrap();
    return prefetchAllPages();
  }, []);

  return (
    <Routes>
      <Route
        path="/login"
        element={<LazyPage>{CLOUD_ENABLED ? <Login /> : <CloudUnavailable />}</LazyPage>}
      />
      <Route
        path="/register"
        element={<LazyPage>{CLOUD_ENABLED ? <Register /> : <CloudUnavailable />}</LazyPage>}
      />
      <Route element={<AppLayout />}>
        <Route
          index
          element={
            <LazyPage>
              <Dashboard />
            </LazyPage>
          }
        />
        <Route
          path="stock/:symbol"
          element={
            <LazyPage>
              <StockDetail />
            </LazyPage>
          }
        />

        <Route
          path="overview"
          element={
            <LazyPage>
              <Overview />
            </LazyPage>
          }
        />
        <Route
          path="portfolio"
          element={
            <LazyPage>
              <Portfolio />
            </LazyPage>
          }
        />
        <Route
          path="dividends"
          element={
            <LazyPage>
              <Dividends />
            </LazyPage>
          }
        />
        <Route
          path="analytics"
          element={
            <LazyPage>
              <Analytics />
            </LazyPage>
          }
        />
        <Route
          path="fire"
          element={
            <LazyPage>
              <FireTracker />
            </LazyPage>
          }
        />
        <Route
          path="rebalance"
          element={
            <LazyPage>
              <Rebalance />
            </LazyPage>
          }
        />
        <Route
          path="tax"
          element={
            <LazyPage>
              <TaxCenter />
            </LazyPage>
          }
        />
        <Route
          path="transactions"
          element={
            <LazyPage>
              <Transactions />
            </LazyPage>
          }
        />
        <Route
          path="assets"
          element={
            <LazyPage>
              <Assets />
            </LazyPage>
          }
        />
        <Route
          path="settings/line"
          element={
            <RequireAuth>
              <LazyPage>
                <LineSettings />
              </LazyPage>
            </RequireAuth>
          }
        />
        <Route
          path="settings/data"
          element={
            <LazyPage>
              <DataSettings />
            </LazyPage>
          }
        />

        <Route
          path="*"
          element={
            <LazyPage>
              <NotFound />
            </LazyPage>
          }
        />
      </Route>
    </Routes>
  );
}
