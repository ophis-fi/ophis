import json
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import security_watch as watch


class Checks(unittest.TestCase):
    def test_registration_restricted_and_normal_traffic(self):
        def log(path, status=404, method='GET'):
            return f'request_summary method="{method}" uri="{path}" user_agent="browser" status={status} elapsed=1ms'
        normal = [log('/api/v1/partners/0x123', 200), log('/ref/codes', 201, 'POST'),
                  log('/api/v1/orders?next=/restricted/abc', 200), log('/restricted/api', 204, 'OPTIONS')]
        self.assertEqual(watch.requests(normal, watch.ORDERBOOK), {})
        probe = log('/api/%2e%2e/restricted/api/v1/partner_fees?ignored=1')
        self.assertEqual(watch.requests([probe] * 2, watch.ORDERBOOK), {})
        self.assertIn('RestrictedProbes', watch.requests([probe] * 3, watch.ORDERBOOK))
        self.assertIn('UnexpectedApiSuccess', watch.requests([log('/restricted/api', 200)], watch.ORDERBOOK))
        self.assertIn('FeeRegistrationAttempt', watch.requests([log('/api/v1/partners', 422, 'POST')], watch.ORDERBOOK))
        marker = ' restricted_authorized=true x_trace_id="test"'
        approved = log('/restricted/api', 200) + marker
        self.assertEqual(watch.requests([approved] * 3, watch.ORDERBOOK), {})
        spoofed = log('/restricted/api', 200).replace('browser', ' restricted_authorized=true ')
        self.assertIn('UnexpectedApiSuccess', watch.requests([spoofed], watch.ORDERBOOK))
        registration = log('/api/v1/partners', 201, 'POST') + marker
        self.assertIn('UnexpectedApiSuccess', watch.requests([registration], watch.ORDERBOOK))
        nginx = 'local - - [date] "POST /api/v1/partners HTTP/1.1" 201 10 "-" "-"'
        self.assertIn('UnexpectedApiSuccess', watch.requests([nginx], watch.NGINX))

    @patch.object(watch, 'run')
    def test_safe_and_registry(self, run):
        for threshold, modules, expected in [(2, [], False), (1, [], True), (2, ['unknown'], True)]:
            run.side_effect = ['10', json.dumps([list(watch.OWNERS)]), json.dumps([threshold]),
                               json.dumps([modules, '0x' + '0' * 39 + '1'])]
            self.assertEqual(bool(watch.safe()), expected)
        run.side_effect = ['[partner-fee-registry]\nregistration-enabled=true\nregistry-enabled=true', '1']
        self.assertEqual(set(watch.registry('book', 'db', 'config')), {'FeeRegistryChanged', 'FeePolicyChanged'})

    @patch.object(watch, 'run')
    def test_exact_approved_registry(self, run):
        flags = '[partner-fee-registry]\nregistration-enabled=false\nregistry-enabled=true'
        approved = ['40d5faafb4540fb1f8f0af5b293425d11cd07fb4', 'mtpelerin', 50, 'active']
        for rows, should_alert in [
            ([approved], False),
            ([], True),
            ([approved, ['11' * 20, 'another', 50, 'active']], True),
            ([['11' * 20, 'mtpelerin', 50, 'active']], True),
            ([[approved[0], 'other', 50, 'active']], True),
            ([[approved[0], 'mtpelerin', 51, 'active']], True),
            ([[approved[0], 'mtpelerin', 50, 'suspended']], True),
        ]:
            with self.subTest(rows=rows):
                run.side_effect = [flags, json.dumps(rows)]
                self.assertEqual('FeeRegistryChanged' in watch.registry('book', 'db', 'config'), should_alert)
        run.side_effect = [flags.replace('registration-enabled=false', 'registration-enabled=true'), json.dumps([approved])]
        self.assertEqual(set(watch.registry('book', 'db', 'config')), {'FeePolicyChanged'})
        run.side_effect = [flags, 'malformed']
        with self.assertRaises(ValueError):
            watch.registry('book', 'db', 'config')

    def test_asset_and_redirect_controls(self):
        self.assertIsNone(watch.NoRedirect().redirect_request(None))
        with patch.object(watch, 'fetch', return_value='src="https://elsewhere.test/static/app-abc.js"') as fetch:
            with self.assertRaises(ValueError):
                watch.frontend()
            self.assertEqual(fetch.call_count, 1)
        with patch.object(watch, 'fetch', return_value='// ' + watch.FEE_SAFE):
            self.assertIn('SdkRecipientChanged', watch.sdk())

    @patch.object(watch, 'Path')
    @patch.object(watch.HTTP, 'open')
    def test_scoped_firewall_alerts(self, open_url, path):
        config = path.home.return_value.__truediv__.return_value
        config.stat.return_value.st_mode = 0o600
        config.read_text.return_value = json.dumps({'zone': 'zone', 'rule': 'approved-rule', 'token': 'fixture'})
        response = open_url.return_value.__enter__.return_value
        now = datetime.now(timezone.utc)
        blocked = {'clientRequestHTTPMethodName': 'HEAD', 'clientRequestPath': '/restricted/'}
        registration = {'clientRequestHTTPMethodName': 'POST', 'clientRequestPath': '/api/v1/partners'}

        def check(events):
            response.read.return_value = json.dumps({'data': {'viewer': {'zones': [{'firewallEventsAdaptive': events}]}}})
            return watch.firewall(now)

        self.assertEqual(check([blocked] * 2), {})
        self.assertEqual(set(check([blocked] * 3 + [registration])), {'FirewallRegistration', 'FirewallProbes'})
        req = open_url.call_args.args[0]
        self.assertEqual(json.loads(req.data)['variables']['filter']['ruleId'], 'approved-rule')
        self.assertNotIn(b'fixture', req.data)
        response.read.return_value = '{"errors":[{}]}'
        with self.assertRaises(ValueError):
            watch.firewall(now)
        config.stat.return_value.st_mode = 0o644
        with self.assertRaises(PermissionError):
            watch.firewall(now)

    @patch.object(watch.HTTP, 'open')
    @patch.object(watch, 'check_logs', side_effect=ValueError('private request'))
    @patch.object(watch, 'registry', return_value={})
    def test_delivery(self, registry, logs, open_url):
        now = datetime.now(timezone.utc)
        self.assertEqual(watch.monitor('cadia', False, now), 1)
        open_url.assert_not_called()
        open_url.return_value.__enter__.return_value.status = 200
        watch.monitor('cadia', True, now)
        request = open_url.call_args.args[0]
        self.assertEqual(request.full_url, 'http://127.0.0.1:9097/api/v2/alerts')
        self.assertNotIn(b'private', request.data)
        alert, = json.loads(request.data)
        self.assertEqual(datetime.fromisoformat(alert['startsAt']), now)
        self.assertEqual(datetime.fromisoformat(alert['endsAt']), now + timedelta(minutes=7))
        labels = alert['labels']
        self.assertEqual(labels['severity'], 'critical')
        self.assertEqual(labels['category'], 'security')
