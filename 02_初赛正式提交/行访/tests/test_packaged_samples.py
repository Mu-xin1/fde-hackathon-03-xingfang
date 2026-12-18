"""Reproduce the handoff material and independent retest fixtures without a web server."""
import json
import tempfile
import unittest
from pathlib import Path

from core.pilot import calculate
from generate_deliverables import generate_all_files

ROOT = Path(__file__).resolve().parents[1]
KIT = ROOT / 'retest'


def load_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


class PackagedSamples(unittest.TestCase):
    def test_handout_is_generated_from_the_untouched_public_case(self):
        expected = ROOT / 'deliverables'
        with tempfile.TemporaryDirectory() as temp:
            snap = generate_all_files(ROOT / 'data/public.json', temp)
            actual = Path(temp)
            for filename in [f'{i:02d}_*.md' for i in range(1, 8)]:
                [source] = expected.glob(filename)
                self.assertEqual(source.read_text(encoding='utf-8'),
                                 (actual / source.name).read_text(encoding='utf-8'))
            self.assertEqual(load_json(expected / 'snapshot_before_after.json'), snap)
        self.assertEqual(snap['baseline_input'], load_json(ROOT / 'data/public.json'))
        self.assertEqual(snap['mutated_input'], load_json(KIT / 'one_person.json'))
        independent = load_json(ROOT / 'data/public.json')
        independent['visit_records'][0]['text'] = independent['visit_records'][0]['text'].replace(
            '午间高峰有两名店员。', '高峰时只有一人，无法手动核销。')
        self.assertEqual(snap['mutated_input'], independent)
        scores = snap['coach_evaluations']
        pair = [scores[k] for k in ('baseline_same_answer', 'mutated_stale_fail')]
        self.assertEqual([x['pass_count'] for x in pair], [4, 3])
        self.assertEqual([x['checkpoints'][2]['status'] for x in pair], ['PASS','FAIL'])
        self.assertEqual([x['id'] for x in pair[-1]['checkpoints'] if x['status'] == 'FAIL'], ['CP-03'])

    def test_reordered_clients_are_generated_separately(self):
        with tempfile.TemporaryDirectory() as temp:
            generate_all_files(KIT / 'retest.json', temp)
            records = [load_json(file) for file in sorted(Path(temp).glob('customer-*/snapshot*.json'))]
        self.assertEqual([s['baseline_input']['visit_records'] for s in records],
                         [[v] for v in load_json(KIT / 'retest.json')['visit_records']])
        chain, first, second = [s['baseline_output'] for s in records]
        facts = chain['chain_packages'][0]['extracted_facts']
        self.assertEqual((facts['total_stores'],facts['pilot_stores']), (18,2))
        self.assertFalse(chain['single_store_cards'])
        a, b = (s['single_store_cards'][0] for s in (first, second))
        self.assertIn('小范围试用', a['trial_proposal']['badge'])
        self.assertEqual(b['trial_proposal']['badge'], '暂不试用')
        self.assertIn('毛利',b['trial_proposal']['plan'])

    def test_mapping_and_order_fixture_errors_are_actionable(self):
        read = lambda file: (KIT / file).read_text(encoding='utf-8')
        with self.assertRaisesRegex(ValueError, '缺少'):
            calculate({'csv':read('orders_missing_fields.csv'), 'pilot_count':2})
        cfg = {'csv':read('orders.csv'), 'pilot_count':2, 'month':'2026-11'}
        raw = calculate(cfg)
        self.assertEqual(raw['selected'],['01','02'])
        self.assertEqual(raw['duplicates'],1)
        self.assertEqual(raw['excluded'],{'退单或取消':2,'范围外':2,'非会员':1})
        self.assertEqual([(r['repeat'],r['members']) for r in raw['groups']],[(0,2),(0,2)])
        cfg.update(mapped=True,verified=True)
        with self.assertRaisesRegex(ValueError, '未匹配'):
            calculate(dict(cfg,mapping=read('mapping_incomplete.csv')))
        cfg.update(mapping=read('mapping.csv'))
        for change, counts in [
            ({}, (1,3)), ({'refund':'net'}, (2,3)), ({'dedup':'days'}, (1,3)),
            ({'month':'2026-12'}, (0,1)), ({'month':'2026-11','pilot_count':3},(2,3))
        ]:
            cfg.update(change)
            [g] = calculate(cfg)['groups']
            self.assertEqual((g['repeat'],g['members']),counts)

