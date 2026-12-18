"""Run a loopback HTTP stub. Does not call a provider or use a real key."""
import json
import os
import threading
import unittest
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from unittest.mock import patch

from core.llm_task_loop import TaskLoopRunner
from core.visit_questions import respond
from server import VisitServer


class Loopback(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        self.server.received.append((self.path, self.headers.get('Authorization'), body))
        reply = self.server.answers.pop(0) if self.server.answers else 503
        if isinstance(reply, int):
            self.send_response(reply)
            self.send_header('Location', '/do-not-follow')
            self.end_headers()
            return
        message = json.dumps({'choices': [{'message': {'content': json.dumps(reply)}}]}).encode('utf8')
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(message)))
        self.end_headers()
        self.wfile.write(message)


class TransportTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = json.loads((Path(__file__).resolve().parents[1] / 'data/public.json').read_text(encoding='utf-8'))
        cls.s = VisitServer(('127.0.0.1', 0), Loopback)
        cls.t = threading.Thread(target=cls.s.serve_forever, kwargs={'poll_interval': .03}, daemon=True)
        cls.t.start()
        cls.stub = {'base_url': 'http://127.0.0.1:%d/v1' % cls.s.server_port, 'api_key': 'wire-fixture', 'model': 'unit-stub'}

    @classmethod
    def tearDownClass(cls):
        cls.s.shutdown()
        cls.s.server_close()
        cls.t.join(3)

    def setUp(self):
        bypass = patch.dict(os.environ, {'no_proxy': '127.0.0.1', 'NO_PROXY': '127.0.0.1'})
        bypass.start()
        self.addCleanup(bypass.stop)
        self.s.received = []
        self.s.answers = []
        self.runner = TaskLoopRunner()

    def test_loopback_starts_without_reverse_dns(self):
        with patch('socket.getfqdn', side_effect=AssertionError('Unneeded reverse DNS')):
            with VisitServer(('127.0.0.1', 0), Loopback) as httpd:
                self.assertEqual(httpd.server_name, '127.0.0.1')
                self.assertEqual(httpd.server_port, httpd.socket.getsockname()[1])
                self.assertGreater(httpd.server_port, 0)

    def test_signal_retry(self):
        self.s.answers = [
            {'signals': {'S01': {'intent': 'goal', 'quote': '保证收益翻倍'}}},
            {'signals': {'S01': {'intent': 'goal', 'quote': '下周再买一杯'}}},
        ]
        result = self.runner.generate_materials(self.data, self.stub)
        self.assertNotIn('保证收益', str(result))
        self.assertNotIn('wire-fixture', str(result))
        meta = result['generation_meta']
        self.assertTrue(meta['retried'])
        self.assertEqual(meta['signals']['S01']['quote'], '下周再买一杯')
        self.assertEqual(len(self.s.received), 2)
        path, auth, body = self.s.received[0]
        self.assertEqual((path, auth), ('/v1/chat/completions', 'Bearer wire-fixture'))
        self.assertEqual(body['model'], 'unit-stub')
        self.assertNotIn('product_cards', str(body))
        self.assertEqual(len(self.s.received[1][2]['messages']), 3)

    def test_bounded_rejection_and_unavailable(self):
        self.s.answers = [{'signals': {}, 'note': '禁止带出这段话'}] * 2 + [503, 307]
        result = self.runner.generate_materials(self.data, self.stub)
        self.assertNotIn('禁止带出这段话', str(result))
        self.assertEqual(result['generation_meta']['source'], 'QUALITY_GATE_SAFE_GUARDED')
        for status in (503, 307):
            result = self.runner.generate_materials(self.data, self.stub)
            self.assertEqual(result['generation_meta']['source'], 'LOCAL_FALLBACK_ON_ERROR', status)
            self.assertEqual(result['single_store_cards'], self.runner.generate_materials(self.data, {})['single_store_cards'])
        self.assertEqual(len(self.s.received), 4)

    def test_manual_choice_only(self):
        self.s.answers = [{'choice': 'price', 'quote': '银两'}]
        self.runner.generate_materials(self.data, {})
        respond(self.data, '结账会自动减钱吗？', self.stub)
        self.assertEqual(self.s.received, [])
        result = respond(self.data, '这得多少银两？', self.stub)
        self.assertIn('商务', result['response'])
        self.assertEqual(len(self.s.received), 1)
        self.assertNotIn('visit_records', str(self.s.received[0][2]))

