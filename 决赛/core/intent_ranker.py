"""A small offline search index for clarifying questions, never for claims."""
import math
import re
from collections import Counter
from functools import lru_cache
from unicodedata import normalize

# Handwritten examples only. No customer queries are stored or used for fitting.
EXAMPLES = {
    "price": ("软件怎么收费？", ("每个月花几个钱", "掏多少银子", "按门店算钱", "几家店按店算",
                           "按人头算吗", "一年花多少", "一共得掏多少", "需要买断吗", "这套什么价位")),
    "replace": ("需要换收银系统吗？", ("老机器还要用吗", "老机器得淘汰", "淘汰老设备", "这台机子还能接着使", "原有设备要淘汰吗",
                                  "旧设备还能沿用吗", "我这套还能接着用", "得重新购置设备吗")),
    "pos": ("收银系统能自动减钱吗？", ("收款机自己打折", "不用动手就能扣掉", "钱会自己扣掉",
                                 "能自己抹零吗", "刷完会直接扣吗", "原价能自己变成折后价")),
    "busy": ("忙不过来时谁操作？", ("俩人都脱不开身", "手头正忙", "根本分身乏术", "大家都腾不开手",
                             "两只手都占着", "两个人忙不开", "都抽不出手")),
    "schedule": ("什么时候能上线？", ("开业前能赶上吗", "年前来得及吗", "月底能弄好",
                               "这周之内来得及", "周年庆赶得及吗", "节前能搞定吗")),
    "steps": ("怎么发券和核销？", ("这券怎么使", "第二趟来怎么销掉", "怎么递给顾客", "怎么给到客人",
                            "到客人手里", "券咋使", "怎么把券给出去", "券咋发出去")),
}


def _terms(text):
    clean = re.sub(r"[^\u4e00-\u9fff0-9a-z]", "", normalize("NFKC", text).lower())
    return {clean[i:i+n] for n in (2, 3) for i in range(len(clean) - n + 1)}


def _vector(terms, weights):
    result = {t: weights[t] for t in terms if t in weights}
    length = math.sqrt(sum(w * w for w in result.values()) + len(terms - result.keys()))
    return {t: w / length for t, w in result.items()}


@lru_cache(maxsize=1)
def _index():
    corpus = [(key, _terms(s)) for key, (_, examples) in EXAMPLES.items() for s in examples]
    hits = Counter(word for _, terms in corpus for word in terms)
    weights = {word: math.log((1 + len(corpus)) / (1 + count)) + 1 for word, count in hits.items()}
    return weights, [(key, _vector(terms, weights)) for key, terms in corpus]


def suggest(text):
    """Only offer a clickable reformulation. Ambiguous or weak matches yield nothing."""
    if len(text) > 75 or re.search(r"充值|称重|识别|人脸|退钱|断网|专票|开票|监控|蓝牙|积分|发货|翻倍|短信|支付|密码|外卖|保底", text):
        return None
    weights, index = _index()
    query = _vector(_terms(text), weights)
    scores = dict.fromkeys(EXAMPLES, 0.0)
    for key, example in index:
        overlap = query.keys() & example.keys()
        if len(overlap) >= 2 and any(len(k) == 3 for k in overlap):
            scores[key] = max(scores[key], sum(query[word] * example[word] for word in overlap))
    winner, runner = sorted(scores, key=scores.get, reverse=True)[:2]
    if scores[winner] >= .42 and scores[winner] - scores[runner] >= .14:
        return {"key": winner, "question": EXAMPLES[winner][0]}
    return None
