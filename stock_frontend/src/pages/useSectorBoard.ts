import { useMemo, useState } from 'react';
import { byAppearances, useSectorResearch, type SectorSource } from '../services/sectorResearch';

export type Filter = 'today' | 'persistent' | 'all';
export type Sort = 'rank' | 'appearances' | 'change';

export function useSectorBoard() {
  const [source, setSource] = useState<SectorSource>('kaipan');
  const [window, setWindow] = useState(5);
  const [date, setDate] = useState('');
  const [filter, setFilter] = useState<Filter>('today');
  const [sort, setSort] = useState<Sort>('rank');
  const [search, setSearch] = useState('');
  const query = useSectorResearch(source, window, date);
  const { data } = query;
  const rows = useMemo(() => {
    const result = (data?.rows || []).filter(r => {
      if (search && !`${r.name}${r.code}`.toLowerCase().includes(search.toLowerCase().trim())) return false;
      if (filter === 'today') return r.rank !== null;
      if (filter === 'persistent') return r.streak >= 3;
      return true;
    });
    return result.sort((a, b) => sort === 'appearances' ? byAppearances(a, b)
      : sort === 'change' ? (b.rank_change ?? -99) - (a.rank_change ?? -99) || (a.rank ?? 99) - (b.rank ?? 99)
      : (a.rank ?? 99) - (b.rank ?? 99) || b.appearances - a.appearances);
  }, [data, search, filter, sort]);
  const heatRows = [...(data?.rows || [])].sort((a, b) => b.appearances - a.appearances || (a.best_rank ?? 99) - (b.best_rank ?? 99)).slice(0, 12);
  const activeDateIndex = data?.dates.indexOf(data.date) ?? -1;
  const switchSource = (next: SectorSource) => { setSource(next); setDate(''); };
  return {
    query, source, switchSource, window, setWindow, date, setDate, activeDateIndex,
    filter, setFilter, sort, setSort, search, setSearch, rows, heatRows,
  };
}
