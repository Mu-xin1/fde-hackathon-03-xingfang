"""Invented owner utterances. The offline index only proposes an interpretation."""
import json
import unittest
from pathlib import Path
from core.visit_questions import respond, _classify

EXAMPLES = json.loads(r'''[
 [
  "你这玩意儿一年得掏多少银子？",
  "price"
 ],
 [
  "我们这种小店要花几个钱？",
  "price"
 ],
 [
  "是按人头算还是按店算？",
  "price"
 ],
 [
  "老机器是不是得淘汰？",
  "replace"
 ],
 [
  "我这台老家伙还能接着使不？",
  "replace"
 ],
 [
  "我现在这套还能接着使吗？",
  "replace"
 ],
 [
  "刷完券会自己抹零么？",
  "pos"
 ],
 [
  "扫完后那笔钱会自己扣掉不？",
  "pos"
 ],
 [
  "这套东西自己打折吗？",
  "pos"
 ],
 [
  "那会儿我俩都脱不开身咋整？",
  "busy"
 ],
 [
  "要是两只手都占着呢？",
  "busy"
 ],
 [
  "我一个人招呼客人腾不开手咋办？",
  "busy"
 ],
 [
  "下周开业能赶上吗？",
  "schedule"
 ],
 [
  "周末之前来得及吗？",
  "schedule"
 ],
 [
  "月底能弄好吗？",
  "schedule"
 ],
 [
  "客人第二趟来了券怎么使？",
  "steps"
 ],
 [
  "这张券要怎么给到客人手里？",
  "steps"
 ],
 [
  "老顾客再进店怎么操作？",
  "steps"
 ],
 [
  "发短信提醒到期怎么弄？",
  null
 ],
 [
  "能开专票吗？",
  null
 ],
 [
  "猫能来店里吗？",
  null
 ],
 [
  "能保证利润翻倍吗？",
  null
 ],
 [
  "不想做了，下周别来了",
  null
 ],
 [
  "断网时还能接着使吗？",
  null
 ],
 [
  "库存计件是按人头算的吗？",
  null
 ],
 [
  "微信小程序自己打折吗？",
  null
 ],
 [
  "店里外卖怎么发货？",
  null
 ],
 [
  "能拍照识别顾客吗",
  null
 ],
 [
  "老机器能称重吗？",
  null
 ]
]''')


class ClarifyTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = json.loads((Path(__file__).resolve().parents[1] / 'data/public.json').read_text(encoding='utf-8'))

    def test_unfamiliar_question(self):
        for question, expected in EXAMPLES:
            with self.subTest(question=question):
                first = respond(self.data, question, {}, include_context=True)
                if expected is None:
                    self.assertNotIn('similar', first)
                    continue
                if 'similar' in first:
                    self.assertIn('核实', first['response'])
                    self.assertEqual(first['similar']['key'], expected)
                    self.assertEqual(first['refs'], ['S01'])
                    selected = first['similar']['question']
                    self.assertIn(expected, _classify(selected, {})[0])
                    second = respond(self.data, selected, {}, include_context=True)
                    self.assertNotIn('similar', second)
                    if expected == 'pos':
                        self.assertIn('没有验证结果', second['response'])
                        self.assertIn('接口权限', second['next_action'])
                else:
                    self.assertIn(expected, _classify(question, {})[0])

    def test_no_nudge_while_on_hold(self):
        payload = json.loads(json.dumps(self.data))
        payload['visit_records'][0]['text'] += '不想做了，下周别来了。'
        result = respond(payload, '几家店按店算吗？', {}, include_context=True)
        self.assertNotIn('similar', result)
        self.assertIn('不安排试用', respond(payload, '试一下吧？', {})['response'])

