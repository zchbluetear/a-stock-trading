import unittest
from unittest.mock import patch

import pandas as pd

import intraday
from utils import get_secid, get_stock_code_format


def sample_bars():
    rows = [
        ('2026-12-15 15:00', 200),
        ('2026-12-16 09:30', 201),
        ('2026-12-16 09:31', 202),
        ('2026-12-16 11:30', 203),
        ('2026-12-16 12:01', 204),
        ('2026-12-16 13:01', 205),
        ('2026-12-16 14:57', 206),
        ('2026-12-16 15:00', 207),
    ]
    return pd.DataFrame({'datetime': pd.to_datetime([r[0] for r in rows]), 'close': [r[1] for r in rows]})


class IntradayChecks(unittest.TestCase):
    def setUp(self):
        intraday._snapshot.cache_clear()
        self.addCleanup(intraday._snapshot.cache_clear)

    def test_trading_minutes_do_not_include_another_day_or_break(self):
        series = intraday.session_closes(sample_bars())
        self.assertEqual(series['date'], '2026-12-16')
        self.assertEqual(series['count'], 5)
        values = series['data']
        self.assertEqual(len(values), 240)
        self.assertEqual(values[0], 202)
        self.assertEqual(values[119:121], [203, 205])
        self.assertEqual(values[-4:], [206, None, None, 207])

    @patch('intraday.get_minute_kline')
    @patch('intraday.monotonic')
    def test_expiry_and_failed_refresh(self, clock, fetch):
        clock.side_effect = [10, 69, 70, 71]
        fetch.side_effect = [sample_bars(), None, sample_bars()]
        first = intraday.minute_bars('600519')
        self.assertIs(first, intraday.minute_bars('sh600519'))
        fetch.assert_called_once_with('sh600519', scale=1, datalen=240)
        self.assertIsNone(intraday.minute_bars('600519'))
        self.assertIsNotNone(intraday.minute_bars('600519'))
        self.assertEqual(fetch.call_count, 3)

    @patch('intraday.get_minute_kline')
    def test_stock_and_index_use_separate_caches(self, fetch):
        fetch.return_value = sample_bars()
        self.assertEqual(get_stock_code_format('000001'), 'sz000001')
        self.assertEqual(get_stock_code_format('1A0001'), 'sh000001')
        self.assertEqual(get_secid('000001'), '0.000001')
        self.assertEqual(get_secid('sh000001'), '1.000001')
        intraday.minute_bars('000001')
        intraday.minute_bars('sz000001')
        intraday.minute_bars('sh000001')
        self.assertEqual(fetch.call_count, 2)


if __name__ == '__main__':
    unittest.main()
