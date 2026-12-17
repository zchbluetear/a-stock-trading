import unittest
from datetime import date, timedelta
from unittest.mock import patch

import pandas as pd

from auction_scanner import get_auction_sector_data


class AuctionTests(unittest.TestCase):
    @patch("auction_scanner.ak.stock_zt_pool_em")
    def test_names_and_date(self, fetch):
        industries = ["摩托车及", "房地产开", "汽车零部", "半导体", "计算机设备", "未知行业"]
        pool = pd.DataFrame({
            "代码": range(len(industries)), "名称": "测试", "涨跌幅": 10,
            "最新价": 10, "连板数": 1, "封板资金": 1, "首次封板时间": 93000,
            "所属行业": industries,
        })
        fetch.side_effect = [pool, pd.DataFrame(), pool]
        rows = get_auction_sector_data()
        self.assertEqual(fetch.call_count, 1)
        self.assertNotIn("fallback_date", rows[0])
        self.assertEqual([row["industry"] for row in rows], [
            "摩托车及其他", "房地产开发", "汽车零部件", "半导体", "计算机设备", "未知行业",
        ])
        previous = get_auction_sector_data()
        self.assertEqual(previous[0]["fallback_date"], (date.today() - timedelta(days=1)).isoformat())
