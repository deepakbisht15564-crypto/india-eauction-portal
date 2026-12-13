import unittest
from datetime import datetime, timedelta, timezone

from collector import ListingPageParser, enrich_listing_from_notice, existing_live_listings, format_auction_date, infer_state, is_allowed_notice_url, notice_link_from_page, parse_date, parse_notice_text, parse_table_rows


class CollectorTests(unittest.TestCase):
    def setUp(self):
        future = datetime.now(timezone.utc).date() + timedelta(days=30)
        self.future_date = future.strftime("%d/%m/%Y")
        self.source = {
            "name": "Test Bank",
            "url": "https://bank.example/",
            "bank": "Test Bank",
        }

    def test_extracts_only_future_table_rows_with_notice_links(self):
        markup = f"""
        <table>
          <tr><th>Property Description</th><th>Location</th><th>Reserve Price</th>
              <th>EMD Amount</th><th>Auction Date</th><th>Notice</th></tr>
          <tr><td>Flat in Sector 8</td><td>Gurugram, Haryana</td><td>Rs. 45,00,000</td>
              <td>Rs. 4,50,000</td><td>{self.future_date}</td>
              <td><a href="/sale-notice.pdf">Sale Notice</a></td></tr>
        </table>
        """
        parser = ListingPageParser()
        parser.feed(markup)

        listings = parse_table_rows(parser, self.source)

        self.assertEqual(len(listings), 1)
        self.assertEqual(listings[0]["property"], "Flat in Sector 8")
        self.assertEqual(listings[0]["state"], "Haryana")
        self.assertEqual(listings[0]["noticeUrl"], "https://bank.example/sale-notice.pdf")
        self.assertFalse(listings[0]["isDemo"])

    def test_ignores_rows_without_original_notice_link(self):
        markup = f"""
        <table>
          <tr><th>Property</th><th>Auction Date</th></tr>
          <tr><td>Plot in Delhi</td><td>{self.future_date}</td></tr>
        </table>
        """
        parser = ListingPageParser()
        parser.feed(markup)

        self.assertEqual(parse_table_rows(parser, self.source), [])

    def test_parses_labeled_sale_notice_fields(self):
        auction_date = (datetime.now(timezone.utc).date() + timedelta(days=30)).strftime("%d %b %Y")
        text = f"""
        Description of immovable property: Residential plot in Sector 4, Haryana
        Reserve Price: Rs. 50,00,000
        EMD: Rs. 5,00,000
        Date and Time of e-auction: {auction_date}
        """

        listing = parse_notice_text(text, self.source, "https://bank.example/notice.pdf")

        self.assertIsNotNone(listing)
        self.assertIn("Residential plot", listing["property"])
        self.assertEqual(listing["state"], "Haryana")
        self.assertEqual(listing["noticeUrl"], "https://bank.example/notice.pdf")

    def test_date_parser_uses_indian_day_first_dates(self):
        parsed = parse_date("05/06/2027")
        self.assertEqual((parsed.month, parsed.day), (6, 5))

    def test_infers_state_from_city_without_using_bank_name(self):
        self.assertEqual(infer_state("Kolkata"), "West Bengal")

    def test_date_only_listing_does_not_show_a_fake_midnight_time(self):
        parsed = parse_date("22/01/2027")
        self.assertEqual(format_auction_date(parsed, "22/01/2027"), "22 Jan 2027")

    def test_pdf_notice_enriches_missing_reserve_and_emd(self):
        auction_date = (datetime.now(timezone.utc).date() + timedelta(days=30)).strftime("%d %b %Y")
        listing = {"reservePrice": "See official notice", "emd": "See official notice"}
        text = f"""
        Description of the property: Residential plot in Gurugram, Haryana
        Reserve Price: Rs. 45,00,000
        EMD: Rs. 4,50,000
        Date of Auction: {auction_date}
        """

        enriched = enrich_listing_from_notice(text, listing)

        self.assertEqual(enriched["reservePrice"], "₹45,00,000")
        self.assertEqual(enriched["emd"], "₹4,50,000")
        self.assertEqual(enriched["state"], "Haryana")

    def test_demo_records_are_never_carried_forward_as_live_data(self):
        current = {
            "isDemo": True,
            "auctions": [{"id": "DEMO-2027-001", "auctionDateIso": "2027-01-12"}],
        }

        self.assertEqual(existing_live_listings(current, datetime.now(timezone.utc).date()), [])

    def test_notice_links_must_use_an_approved_auction_domain(self):
        self.assertTrue(is_allowed_notice_url("https://sbi.bank.in/sale-notice.pdf"))
        self.assertFalse(is_allowed_notice_url("https://unrelated.example/sale-notice.pdf"))

    def test_listing_detail_must_link_to_a_sale_notice(self):
        source = {
            "name": "Public aggregator",
            "url": "https://bankauctions.in/",
            "bank": "See official notice",
        }
        markup = f"""
        <table>
          <tr><th>Institution</th><th>Property Details</th><th>City</th>
              <th>Reserve Price</th><th>Auction Date</th><th>View</th></tr>
          <tr><td>Karnataka Bank</td><td>Flat in Salt Lake</td><td>Kolkata</td>
              <td>₹50,00,000</td><td>{self.future_date}</td>
              <td><a href="/property/123">View</a></td></tr>
        </table>
        """
        parser = ListingPageParser()
        parser.feed(markup)
        candidate, = parse_table_rows(parser, source)
        detail = ListingPageParser()
        detail.feed('<a href="https://sbi.bank.in/sale-notice.pdf">Download Sale Notice</a>')

        notice_url = notice_link_from_page(detail, "https://bankauctions.in/property/123", source)

        self.assertEqual(candidate["bank"], "Karnataka Bank")
        self.assertEqual(candidate["state"], "West Bengal")
        self.assertEqual(candidate["_detailUrl"], "https://bankauctions.in/property/123")
        self.assertEqual(notice_url, "https://sbi.bank.in/sale-notice.pdf")


if __name__ == "__main__":
    unittest.main()
