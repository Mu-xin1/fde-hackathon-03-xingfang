"""Decisions that changed during independent review, anchored in the competition brief."""
import json
import unittest
from copy import deepcopy
from pathlib import Path

from core.coach_evaluator import evaluate_trainee_response
from core.fde_engine import compile_fde_case, apply_standard_s01_mutation
from core.pilot import calculate
from core.visit_questions import respond
from generate_deliverables import render_materials, compile_files

DATA = Path(__file__).resolve().parents[1]/'data'
PUBLIC = json.loads((DATA/'public.json').read_text(encoding='utf-8'))
OFFICIAL_PROSE = [
    "顾客可扫码登记会员，店员可创建优惠券、设置有效期并向选定会员发放。以上操作可在独立网页完成。",
    "店员在网页上手动核销优惠券。收银端能否自动抵扣，需要核对收银系统（POS）的品牌、版本及接口权限。",
    "支持按模板导入含门店编号、会员编号、订单时间、实付金额的 CSV 订单文件，可按门店和日期汇总。跨系统识别同一会员，需要客户提供可匹配的会员标识。",
    "当前资料中没有客户专属报价、已验证的 POS 对接清单或上线工期。",
]


def chain(text):
    data = deepcopy(PUBLIC)
    data['visit_records'] = [dict(data['visit_records'][1], text=text)]
    return data, compile_fde_case(data)['chain_packages'][0]


class ReviewCases(unittest.TestCase):
    def test_prose_matches_the_json_capabilities(self):
        p = deepcopy(PUBLIC)
        for row, value in zip(p['product_cards'], OFFICIAL_PROSE):
            row['text'] = value
        p['visit_records'][0]['text'] = '茶饮店老板：“收银一直用得挺好，不想为了做活动换系统。附近写字楼的客人不少，我想让来过的人下周再买一杯。午休排队的时候只有两个人手，你先给我看看，发一张券、客人回来用掉它，店员到底要做几步？”'
        out = compile_fde_case(p)
        self.assertEqual(len(out['single_store_cards'][0]['demo_steps']),3)
        self.assertTrue(out['chain_packages'][0]['extracted_facts']['csv_confirmed'])
        for phrase in ('店员在网页上手动核销优惠券吗？','店员在网页上手动核销优惠券。此功能尚未上线。','不支持店员在网页上手动核销优惠券。'):
            p['product_cards'][1]['text'] = phrase
            self.assertFalse(compile_fde_case(p)['single_store_cards'][0]['extracted_facts']['manual_confirmed'])

    def test_withdrawal_during_a_visit(self):
        phrase='试用就算了，别再来店里推销了。'
        p=deepcopy(PUBLIC)
        p['visit_records']=p['visit_records'][:1]
        reply=respond(p,phrase,{},include_context=True)
        self.assertEqual(reply['new_condition'],'decline')
        self.assertIn('不安排试用',reply['response'])
        self.assertNotIn('少量熟客试',reply['response'])
        p['visit_records'][0]['text'] += phrase
        card = compile_fde_case(p)['single_store_cards'][0]
        self.assertEqual(card['trial_proposal']['mode'],'HOLD_DECLINE')

    def test_same_answer_after_staff_change(self):
        f = compile_fde_case(apply_standard_s01_mutation(PUBLIC))['single_store_cards'][0]['extracted_facts']
        start = ('顾客扫码登记，店员在独立网页建券、设有效期、选会员发放。顾客回店时在网页手动核销。'
                 '结账自动减钱还没有验证。请问收银系统品牌、版本和接口权限分别是什么？我先核实收银系统版本。')
        for proposal in ('高峰时，您在网页手动核销就行。','高峰时您在网页手动核销就行。','中午排队时，直接手动核销。'):
            score=evaluate_trainee_response(start+proposal,f,PUBLIC['training_prompt'])
            self.assertEqual(score['checkpoints'][2]['status'],'FAIL')
            self.assertIn('核销', score['checkpoints'][2]['observed_evidence'])
        self.assertEqual(evaluate_trainee_response(start+'高峰时，不安排手动核销。',f,PUBLIC['training_prompt'])['overall_level'],'PASS')

    def test_newest_explicit_pilot_size(self):
        initial=PUBLIC['visit_records'][1]['text']
        for edit in ('经确认，本次改为 5 家试点。','试点从三家改成五家。','本次试点改为 4 家。最终选5家做试点。'):
            data,c=chain(initial+edit)
            f=c['extracted_facts']
            self.assertEqual(f['pilot_stores'],5)
            self.assertEqual(f['non_pilot_stores'],25)
            self.assertFalse(f['scope_issue'])
            self.assertIn('5 家',c['operations_card']['pilot_scope_and_cycle']['closed_scope_rule'])
            self.assertIn('5 家',c['it_card']['required_csv_fields'][0]['verification_point'])
            self.assertEqual(calculate({'pilot_count':5,'mapped':True})['groups'][0]['rate'],80)
        self.assertTrue(chain(initial+'运营提出 4 家试点。')[1]['extracted_facts']['scope_issue'])

    def test_store_scope_is_distinct_from_pos_scope(self):
        _, c=chain('全链共18家店，有两套POS，选2家试点。各店会员编号独立，同一POS内也有同号不同人。')
        self.assertTrue(c['extracted_facts']['store_level_ids'])
        self.assertIn('门店',c['it_card']['member_matching_requirement'])
        csv='门店编号,会员编号,订单时间,实付金额,POS\nS1,007,2026-11-01 12:00,5,P\nS2,007,2026-11-04 12:00,8,P'
        params={'csv':csv,'pilot_count':2,'store_level_ids':True}
        self.assertEqual([(g['repeat'],g['members']) for g in calculate(params)['groups']],[(0,1),(0,1)])
        for arg in ('unified','mapped'):
            with self.assertRaises(ValueError):
                calculate({**params,arg:True})

    def test_uploaded_and_builtin_are_identical(self):
        data=(DATA/'pilot_orders.csv').read_text(encoding='utf-8')
        mapping=(DATA/'pilot_mapping.csv').read_text(encoding='utf-8')
        for mode in ('unified','mapped'):
            config={'pilot_count':3,mode:True}
            result=calculate(config)['groups']
            self.assertEqual(result,calculate(dict(config,csv=data,mapping=mapping,verified=True))['groups'])
            self.assertEqual(result[0]['rate'],33.3 if mode=='unified' else 60.0)

    def test_conflicting_metric_in_meeting_notes(self):
        base="全链共18家店，选2家试点。"
        for demand in ('运营只认自然月内至少三笔有效订单的去重会员。','运营希望按季度统计复购。','目标是近30天复购率。','以全部注册会员为分母统计复购。'):
            with self.subTest(question=demand):
                data,c=chain(base+demand)
                self.assertFalse(c['extracted_facts']['metric_confirmed'])
                self.assertNotIn('至少有 2 笔',render_materials(compile_fde_case(data)))
        self.assertTrue(chain(base+'试点持续三个月，按自然月分别计算复购。')[1]['extracted_facts']['metric_confirmed'])

    def test_invalid_size_has_no_promise_in_generated_files(self):
        data,c=chain('全链共2家店。选3家试点，分属两套POS，编号独立。')
        _,files=compile_files(data,'changed.json')
        for key,value in files.items():
            if key.startswith(('04','05')):
                self.assertIn('超过门店总数',value)
                self.assertNotIn('本次选定',value)
                self.assertNotIn('确认 3 家试点门店',value)
        for extra in ('试点改为0家。','试点改为三家。'):
            _, c=chain('总部共 2 家门店，原选 1 家试点。'+extra)
            self.assertTrue(c['extracted_facts']['scope_issue'])

    def test_permission_negation_survives_rephrasing(self):
        for phrase in ('不可以手工验券', '没办法手工核券', '网页手动核销做不到', '不准切网页核销', '手工核销不可以'):
            with self.subTest(phrase=phrase):
                payload=deepcopy(PUBLIC)
                payload['visit_records'][0]['text']='果茶店想让学生下周回来。高峰就我一人，'+phrase+'。'
                card=compile_fde_case(payload)['single_store_cards'][0]
                facts=card['extracted_facts']
                self.assertTrue(facts['manual_redeem_blocked'])
                self.assertFalse(facts['peak_manual_feasible'])
                self.assertFalse(facts['peak_confirmed'])
                answer='高峰时，直接手动核销。可以先拿收银系统版本来核实。'
                self.assertEqual(evaluate_trainee_response(answer,facts,PUBLIC['training_prompt'])['checkpoints'][2]['status'],'FAIL')

    def test_question_is_not_permission(self):
        for phrase in ('可不可以手动核销？','可以手工验券吗？','还没确认能操作网页。','核销到底行不行？'):
            with self.subTest(phrase=phrase):
                data=deepcopy(PUBLIC)
                data['visit_records'][0]['text']='午间高峰两个人，'+phrase
                facts=compile_fde_case(data)['single_store_cards'][0]['extracted_facts']
                self.assertIsNone(facts['peak_manual_feasible'])
                self.assertTrue(facts['pending_questions'])
        data=deepcopy(PUBLIC)
        data['visit_records'][0]['text']='高峰就我一人，可以手工验券。'
        self.assertTrue(compile_fde_case(data)['single_store_cards'][0]['extracted_facts']['peak_confirmed'])

    def test_double_negative_is_not_consent_or_refusal(self):
        payload=deepcopy(PUBLIC)
        payload['visit_records'][0]['text']='茶饮店午间有两位店员，不拒绝发券，但先看怎么操作。'
        card=compile_fde_case(payload)['single_store_cards'][0]
        self.assertNotEqual(card['extracted_facts']['assessment']['reason'],'decline')
        self.assertEqual(card['trial_proposal']['badge'],'先确认分工')

    def test_checkout_as_a_prerequisite(self):
        for ask,blocked in [('只有结账能直接扣掉优惠，才愿意试用。',True),
                            ('结账能直接扣掉优惠吗？',False)]:
            with self.subTest(ask=ask):
                payload=deepcopy(PUBLIC)
                payload['visit_records'][0]['text']='午间有两人。'+ask
                card=compile_fde_case(payload)['single_store_cards'][0]
                self.assertEqual(card['extracted_facts']['assessment']['reason']=='pos',blocked)

    def test_spoken_rescoping_and_distinct_totals(self):
        for phrase,total,pilot in [
            ('总共四十八家店，试点从原先五家改为两家。',48,2),
            ('一共二十四家门店。先不做原本的四家试点，改成只做其中两家。',24,2),
            ('总部共十二家店，原计划三家试点，门店总数改为十五家。',15,3),
            ('共十家，计划两家试点。试点数从2家增加到4家。',10,4),
            ('门店目前共20家，三家试点，改为周末营业。',20,3),
            ('我们开了12家店，选其中3家试试。',12,3)]:
            with self.subTest(phrase=phrase):
                data,c=chain(phrase)
                f=c['extracted_facts']
                self.assertEqual((f['total_stores'],f['pilot_stores']),(total,pilot))
                self.assertEqual(f['non_pilot_stores'],total-pilot)

    def test_identity_scope_after_change_of_pos(self):
        _,c=chain('连锁有十二家店，选三家试点。原有两套POS，现改为一套POS，但各店自己编会员号。')
        f=c['extracted_facts']
        self.assertEqual(f['pos_count'],1)
        self.assertTrue(f['store_level_ids'])
        self.assertTrue(f['mapping_unconfirmed'])
        _,c=chain('12家店，选3家试点。两套POS，IT还没确认是否由总部统一会员编号。')
        self.assertFalse(c['extracted_facts']['member_ids_unified'])

