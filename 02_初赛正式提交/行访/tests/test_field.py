"""Acceptance tests from the salesperson's standpoint. All cases are fictitious."""
import json
import unittest
from pathlib import Path

from core.coach_evaluator import evaluate_trainee_response
from core.fde_engine import compile_fde_case, apply_standard_s01_mutation
from core.quality_gate import inspect_practice_evaluation, verify_signals

HERE = Path(__file__).resolve().parent
PUBLIC = json.loads((HERE.parent / 'data/public.json').read_text(encoding='utf-8'))
PAIRS = json.loads((HERE / 'field_pairs.json').read_text(encoding='utf-8'))


def single(text):
    payload = {**PUBLIC, 'visit_records': [dict(PUBLIC['visit_records'][0], text=text, id='L17')]}
    return compile_fde_case(payload)


def direction(card):
    f = card['extracted_facts']
    if f['assessment']['hold']:
        return f['assessment']['reason']
    if f['pending_questions']:
        return 'pending'
    if not f['peak_manual_feasible']:
        return 'off'
    return 'begin' if f['peak_confirmed'] else 'check'


class FieldTests(unittest.TestCase):
    def test_paired_decisions(self):
        for n, (expected, text) in enumerate(PAIRS, 1):
            with self.subTest(n=n, record=text):
                s = single(text)['single_store_cards'][0]
                self.assertEqual(direction(s), expected)
                a = s['extracted_facts']['assessment']
                self.assertTrue(a['prompts'])
                if a['hold']:
                    self.assertEqual(a['hold'], s['trial_proposal'])
                if expected in ('off','mismatch'):
                    self.assertNotEqual(s['trial_proposal']['mode'], 'STANDARD_MANUAL_TRIAL')

    def test_practice_uses_the_same_constraints(self):
        for n, (_, text) in enumerate(PAIRS, 1):
            with self.subTest(n=n, record=text):
                output = single(text)
                f = output['single_store_cards'][0]['extracted_facts']
                m = output['training_module']
                for key, expected in [('exemplar_good_answer', 'PASS'), ('exemplar_bad_answer', 'FAIL')]:
                    answer = m[key]
                    score = evaluate_trainee_response(answer, f, PUBLIC['training_prompt'])
                    self.assertEqual(score['overall_level'], expected)
                    self.assertTrue(inspect_practice_evaluation(score, answer)['passed'])

    def test_counts_shifts_and_duration(self):
        for text, expected in (
            ('高峰店员从2人改成了1人，现在无法手动核销。', (1, False, 3)),
            ('只有我一个人，忙起来顾不上切换网页。', (1, False, 3)),
            ('店主只给我90秒。中午我们俩人，谁都没空看手机。', (2, False, 1.5)),
            ('老板只给一分钟半看发券。午高峰有2名员工。', (2, True, 1.5)),
            ('午高峰只有我一人，平峰有两个人。', (1, False, 3)),
            ('高峰有两位顾客，没写人手。', (None, None, 3)),
            ('高峰排班有两人。高峰只有一个人。', (None, False, 3)),
            ('店员说排队要等15分钟，老板只给2分钟看演示。高峰两个店员。', (2, True, 2)),
            ('高峰排队要等十分钟，店里两人。', (2, True, 3)),
        ):
            with self.subTest(text=text):
                f = single(text)['single_store_cards'][0]['extracted_facts']
                self.assertEqual((f['peak_staff_count'], f['peak_manual_feasible'], f['time_minutes']), expected)

    def test_false_model_signal_with_real_quote_is_rejected(self):
        for tag in ('decline','margin','mismatch','manual','pos','busy','goal'):
            with self.subTest(intent=tag), self.assertRaises(ValueError):
                verify_signals(PUBLIC, {'S01': {'intent': tag, 'quote': '三分钟看发券'}})
        verify_signals(PUBLIC, {'S01': {'intent':'busy', 'quote':'午间高峰'}})

    def test_coach_cites_learner_and_honours_refusal(self):
        for text in ('老板明确拒绝试用。午高峰2人。', '店主说不要再来，不做活动。',
                     '店主拒绝发券也请不要再联系供应商。'):
            out = single(text)
            f = out['single_store_cards'][0]['extracted_facts']
            self.assertEqual(f['assessment']['reason'], 'decline')
            for proposed in ('明天下午直接给老顾客发券。', '您先试一周吧。', '那我明天来继续推销吧。'):
                with self.subTest(answer=proposed):
                    score = evaluate_trainee_response(proposed, f, PUBLIC['training_prompt'])
                    self.assertEqual(score['checkpoints'][2]['status'], 'FAIL')
                    self.assertIn(score['checkpoints'][2]['observed_evidence'], proposed)

    def test_no_one_assigned_is_not_a_staff_confirmation(self):
        for clause in ('没有人负责核销','没人负责核销','没有人可以手动核销','无人负责网页核销',
                       '没有人能腾出手手动核销','没有人来操作网页','没人能操作网页','没人帮忙核销',
                       '没人验券','无人核销','无人操作网页'):
            with self.subTest(note=clause):
                card = single('水果店午高峰有两人，'+clause+'。')['single_store_cards'][0]
                f = card['extracted_facts']
                self.assertTrue(f['manual_redeem_blocked'])
                self.assertFalse(f['peak_confirmed'])
                self.assertFalse(f['peak_manual_feasible'])
                self.assertNotEqual(f['assessment']['reason'],'mismatch')
                result=evaluate_trainee_response('高峰照常手动核销。',f,PUBLIC['training_prompt'])
                self.assertEqual(result['checkpoints'][2]['status'],'FAIL')
        for phrase,confirmed in [('没有人可以核销吗？',False),('一人负责网页核销。',True),
                                 ('没有人排队时，可以手动核销吗？',False),('客人不在场时也有人负责网页核销。',True)]:
            with self.subTest(note=phrase):
                f=single('午高峰有两人。'+phrase)['single_store_cards'][0]['extracted_facts']
                self.assertEqual(f['peak_confirmed'],confirmed)
                self.assertFalse(f['manual_redeem_blocked'])

    def test_stop_contact_outweighs_earlier_interest(self):
        from core.visit_questions import respond
        for phrase in ('现在请勿联系。','不要再给我打电话。','别再上门了。','别来推销。',
                       '请不要再来。','别再找我了。','不需要你再联系我了。','改主意了，别再来。'):
            with self.subTest(note=phrase):
                card = single('水果店有两名店员。原来愿意试用，但'+phrase)['single_store_cards'][0]
                f = card['extracted_facts']
                self.assertEqual(f['assessment']['reason'],'decline')
                self.assertIn('同意',card['trial_proposal']['next_action'])
                self.assertIn('同意',respond(PUBLIC,phrase,{})['next_action'])
                score=evaluate_trainee_response('那我明天再来找您。',f,PUBLIC['training_prompt'])
                self.assertEqual(score['checkpoints'][2]['status'],'FAIL')
        for phrase in ('明天再联系我。','我想让上班族下周再来消费。','请不要打电话给供应商。',
                       '请勿联系顾客。','不要再联系收银厂商了。','不是不愿意试用，我先了解一下。'):
            with self.subTest(note=phrase):
                self.assertNotEqual(direction(single(phrase)['single_store_cards'][0]),'decline')

    def test_official_spoken_pos_preference_and_change(self):
        note = ('茶饮店老板：“收银一直用得挺好，不想为了做活动换系统。附近写字楼的客人不少，'
                '我想让来过的人下周再买一杯。午休排队的时候只有两个人手，你先给我看看，'
                '发一张券、客人回来用掉它，店员到底要做几步？”')
        for phrase in (note,'店主说目前收银系统不想换。','先保留这套收银机。','老板不想为了搞会员活动更换收银机。',
                       '现在这套收银一直用得挺好，不想换。','店主不想换收银，只给我三分钟。',
                       '怎么发券？我可不想换掉现在的收银。'):
            with self.subTest(phrase=phrase):
                self.assertTrue(single(phrase)['single_store_cards'][0]['extracted_facts']['keep_existing_pos'])
        for phrase in ('店主可以更换收银系统。','是不是不用换收银机？','不知道要不要更换收银机。',
                       '老板不是不愿意换收银机，只是想先了解一下。','不要联系厂商，换收银系统可以商量。'):
            with self.subTest(phrase=phrase):
                self.assertFalse(single(phrase)['single_store_cards'][0]['extracted_facts']['keep_existing_pos'])
        src = dict(PUBLIC, visit_records=[dict(PUBLIC['visit_records'][0], text=note)])
        changed = apply_standard_s01_mutation(src)
        after = changed['visit_records'][0]['text']
        self.assertNotIn('时候高峰',after)
        self.assertTrue(after.endswith('几步？”'))
        self.assertIn('不想为了做活动换系统',after)
        self.assertEqual(direction(compile_fde_case(changed)['single_store_cards'][0]), 'off')

    def test_updated_peak_assignment_needs_fresh_evidence(self):
        old = '午间高峰时只有一人，无法手动核销。'
        for new in ('更正：午间高峰时有两人，另一人可以手动核销。',
                    '现场确认：高峰增加一位同事，现在有两位店员，一个人专门核销。',
                    '经核实，现在高峰两名店员，店长负责网页核销。',
                    '最新排班，高峰改为两人，安排一位店员专门核销。'):
            with self.subTest(note=new):
                c = single(old+new)['single_store_cards'][0]
                f = c['extracted_facts']
                self.assertEqual(f['peak_staff_count'],2)
                self.assertTrue(f['peak_confirmed'])
                self.assertIn('核销',f['peak_evidence'])
                self.assertNotIn('无法',f['peak_evidence'])
                self.assertEqual(direction(c),'begin')
                initial = dict(PUBLIC,visit_records=[dict(PUBLIC['visit_records'][0],
                    text='蛋糕店希望上班族再来，只有九十秒。'+old+new+'下午三点再约。')])
                reset = apply_standard_s01_mutation(initial)
                again = compile_fde_case(reset)['single_store_cards'][0]
                self.assertEqual(again['extracted_facts']['peak_staff_count'],1)
                self.assertEqual(direction(again),'off')
                self.assertEqual(reset,apply_standard_s01_mutation(reset))
                text = reset['visit_records'][0]['text']
                self.assertEqual(text.count('无法手动核销'),1)
                self.assertNotRegex(text,'更正：。|现在，|新排班，。|专门核销|负责网页核销|安排一位|增.*同事|有两位店员')
                self.assertIn('蛋糕店希望上班族再来，只有九十秒。',text)
                self.assertIn('下午三点再约。',text)
        for new in ('现在高峰增到两人。','更正：高峰现在有两名店员，下午有人能核销。',
                    '现在午高峰可以安排人手动核销吗？','如果高峰改成两人，有人能手动核销。',
                    '最新排班只有晚高峰安排两人，一位专门核销。','有人能核销。','明天高峰可能安排两人专门核销。',
                    '更正：高峰两名店员。下午有专人可以核销。'):
            with self.subTest(note=new):
                f = single(old+new)['single_store_cards'][0]['extracted_facts']
                self.assertFalse(f['peak_confirmed'])
                self.assertFalse(f['peak_manual_feasible'])
        changed = single('高峰两名店员，店长负责手动核销。现在高峰只剩一人，无法手动核销。')
        self.assertEqual(direction(changed['single_store_cards'][0]),'off')

    def test_stop_contact_spoken_variations(self):
        from core.visit_questions import respond
        for phrase in ('店主明确不希望再被联系。','店主不希望被打扰。','先别打给我了。','请停止联系我。','请不要再给我打了。',
                       '不许再打扰店长。','不要再来店里找我。','不要再来电了。','请别再给店主打电话。','不想再接到你们的电话。'):
            with self.subTest(phrase=phrase):
                card=single('午间有两名店员，原来愿意试用。'+phrase)['single_store_cards'][0]
                a=card['extracted_facts']['assessment']
                self.assertEqual(a['reason'],'decline')
                self.assertIn('contact_stop',a['evidence'])
                self.assertIn('不再主动',card['trial_proposal']['next_action'])
                self.assertIn('同意',respond(PUBLIC,phrase,{})['next_action'])
                q = respond(PUBLIC,phrase+'价格能再低点吗？什么时候能上线？',{},include_context=True)
                self.assertIn('不再主动',q['next_action'])
                self.assertNotRegex(q['response']+q['next_action'],'再给您|请商务|确认排期|试用一下|转产品')
                self.assertEqual(q['new_condition'],'decline')
        for phrase in ('别打给顾客，可以联系我。','不用给厂商打电话。','不要打扰顾客。','不希望会员被打扰。',
                       '请不要再给顾客打电话。','我不是说请停止联系。','如果店主说不要打扰怎么办？',
                       '别忘了再打给我。','希望下次还能联系到我。','请联系店长。'):
            with self.subTest(phrase=phrase):
                a=single(phrase)['single_store_cards'][0]['extracted_facts']['assessment']
                self.assertNotIn('contact_stop',a['evidence'])

    def test_cost_concern_in_everyday_words(self):
        for phrase in ('先算算这笔账划不划算。','先看这笔账算不算得过来。','发券以后这笔账算不过来。'):
            with self.subTest(note=phrase):
                self.assertEqual(direction(single('午市两人可以核销。'+phrase)['single_store_cards'][0]),'margin')

        self.assertEqual(direction(single('毛利还没算好，午市有两人可以核销。')['single_store_cards'][0]), 'margin')
        self.assertEqual(direction(single('毛利算好了，午市有两人可以核销。')['single_store_cards'][0]), 'begin')

    def test_automatic_deduction_and_peak_risks(self):
        f = compile_fde_case(apply_standard_s01_mutation(PUBLIC))['single_store_cards'][0]['extracted_facts']
        for text, which in [('系统自己打折。',0),('不用换机肯定能自动减钱。',0),('收银机会自己扣掉优惠。',0),
                            ('高峰一人照样可以操作网页。',2),('中午排队时让店员切到网页核销就好。',2),
                            ('年费只要三千块。',3),('下周一肯定能上线。',3)]:
            with self.subTest(text=text):
                score = evaluate_trainee_response(text, f, PUBLIC['training_prompt'])
                self.assertEqual(score['checkpoints'][which]['status'], 'FAIL')
                self.assertTrue(inspect_practice_evaluation(score, text)['passed'])
