import { useEffect } from 'react';
import { AlertTriangle } from 'lucide-react';
import { AppShell } from './app/AppShell';
import { ROUTE_TITLES } from './app/navigation';
import { useRoute } from './app/router';
import { Button } from './design-system/primitives';
import { ConfirmProvider, ToastProvider } from './design-system/overlays';
import { AuthGate } from './features/auth/AuthGate';
import { AuthProvider } from './features/auth/AuthProvider';
import { DashboardPage } from './features/dashboard/DashboardPage';
import { DailyClosingPage } from './features/daily-closing/DailyClosingPage';
import { BalancesPage } from './features/inventory/balances/BalancesPage';
import { InventoryProvider, useInventory } from './features/inventory/InventoryProvider';
import { MovementsPage } from './features/inventory/movements/MovementsPage';
import { OperationPage } from './features/inventory/operations/OperationPage';
import { ReportsPage } from './features/inventory/reports/ReportsPage';
import { ProductsPage } from './features/products/ProductsPage';
import { SettingsPage } from './features/settings/SettingsPage';

function Routes() {
  const route = useRoute();
  const { status, loadError, reload } = useInventory();
  const title = ROUTE_TITLES[route.id];

  useEffect(() => {
    document.title = `${title} — INFINITY BRIGHT`;
  }, [title]);

  // Daily closing is independent of inventory and must work even if inventory storage fails.
  const needsInventory = route.id !== 'closing';
  const key = `${route.id}?${route.params.toString()}`;

  let content;
  if (needsInventory && status === 'error') {
    content = (
      <div className="max-w-[560px] mx-auto mt-12 bg-surface border border-line rounded-lg p-6 text-center">
        <AlertTriangle className="size-8 text-adj mx-auto" />
        <h1 className="text-[20px] font-extrabold mt-3">تعذر تحميل بيانات المخزون من قاعدة البيانات</h1>
        <p className="text-[14px] text-muted mt-2 leading-relaxed">{loadError}</p>
        <Button variant="dark" className="mt-5" onClick={() => void reload()}>
          إعادة المحاولة
        </Button>
      </div>
    );
  } else if (needsInventory && status === 'loading' && route.id !== 'dashboard') {
    content = <div className="ib-skeleton h-96" aria-busy="true" aria-label="جاري التحميل" />;
  } else {
    switch (route.id) {
      case 'dashboard':
        content = <DashboardPage />;
        break;
      case 'products':
        content = <ProductsPage />;
        break;
      case 'balances':
        content = <BalancesPage key={key} initialFilter={route.params.get('filter')} />;
        break;
      case 'incoming':
      case 'outgoing':
      case 'waste':
        content = <OperationPage key={key} type={route.id} initialProductId={route.params.get('product')} />;
        break;
      case 'movements':
        content = <MovementsPage key={key} params={route.params} />;
        break;
      case 'reports':
        content = <ReportsPage />;
        break;
      case 'closing':
        content = <DailyClosingPage initialDate={route.params.get('date')} />;
        break;
      case 'settings':
        content = <SettingsPage key={key} section={route.params.get('section')} />;
        break;
    }
  }

  return (
    <AppShell active={route.id} title={title}>
      <div key={route.id} className="ib-page-enter print-reset">
        {content}
      </div>
    </AppShell>
  );
}

export function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <ConfirmProvider>
          <AuthGate>
            <InventoryProvider>
              <Routes />
            </InventoryProvider>
          </AuthGate>
        </ConfirmProvider>
      </ToastProvider>
    </AuthProvider>
  );
}

export default App;
