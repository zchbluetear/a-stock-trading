"""Shared one-minute Sina quotes for charts. Cache only successful responses."""

from functools import lru_cache
from math import isfinite
from threading import Lock
from time import monotonic

import pandas as pd

from data_fetchers import get_minute_kline
from utils import get_stock_code_format


class _MinuteSnapshot:
    def __init__(self):
        self.lock = Lock()
        self.bars = None
        self.expires_at = 0

    def get(self, symbol):
        # Serialize simultaneous requests for one symbol, not the whole watchlist.
        with self.lock:
            now = monotonic()
            if now < self.expires_at:
                return self.bars
            bars = get_minute_kline(symbol, scale=1, datalen=240)
            if bars is None or bars.empty or not {'datetime', 'close'}.issubset(bars):
                return None
            bars = bars.dropna(subset=['datetime', 'close'])
            bars = bars[(bars['close'] > 0) & (bars['close'] < float('inf'))]
            if bars.empty:
                return None
            self.bars = bars.drop_duplicates('datetime', keep='last').sort_values('datetime')
            self.expires_at = now + 60
            return self.bars


@lru_cache(maxsize=256)
def _snapshot(symbol):
    return _MinuteSnapshot()


def minute_bars(code):
    symbol = get_stock_code_format(code)
    return _snapshot(symbol).get(symbol)


def session_closes(bars):
    """09:31–11:30 and 13:01–15:00 are the 240 end-of-minute positions."""
    day = bars['datetime'].iloc[-1].date()
    closes = [None] * 240
    for stamp, close in zip(bars['datetime'], bars['close']):
        if pd.isna(stamp) or stamp.date() != day or not isfinite(close) or close <= 0:
            continue
        minute = stamp.hour * 60 + stamp.minute
        if 571 <= minute <= 690:
            closes[minute - 571] = float(close)
        elif 781 <= minute <= 900:
            closes[120 + minute - 781] = float(close)
    return {'date': day.isoformat(), 'data': closes, 'count': 240 - closes.count(None)}
