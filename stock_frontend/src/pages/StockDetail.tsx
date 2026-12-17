import { useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { StockRealtime } from '../services/api';
import { StockMetrics, useStockDetails } from '../components/StockMetrics';

export default function StockDetail() {
  const { code = '' } = useParams<{ code: string }>();
  const queryClient = useQueryClient();
  const details = useStockDetails(code);
  const name = details.data?.realtime?.name
    || queryClient.getQueryData<StockRealtime>(['realtime', code])?.name;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-baseline gap-x-3">
        <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white">
          {name || code}
        </h1>
        {name && <span className="text-sm text-gray-500 dark:text-gray-400">{code}</span>}
      </header>
      <StockMetrics details={details} />
    </div>
  );
}
