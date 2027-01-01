import { useQuery } from '@tanstack/react-query';
import { loadTwMarket } from '@/lib/twMarket';

export function useTwMarket() {
  const { data } = useQuery({
    queryKey: ['tw-market'],
    queryFn: loadTwMarket,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  return data ?? null;
}
