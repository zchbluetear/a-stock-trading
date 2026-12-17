import { lazy, Suspense } from 'react';
import LoadingSpinner from './LoadingSpinner';

const SentimentDashboard = lazy(() => import('../pages/Sentiment'));

export default function SentimentPanel({ compact = false }: { compact?: boolean }) {
  return (
    <Suspense fallback={<LoadingSpinner className="h-64" />}>
      <SentimentDashboard compact={compact} />
    </Suspense>
  );
}
