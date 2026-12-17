# -*- coding: utf-8 -*-
"""Socoachrates 评测集 CSV 校验脚本。

用法:
    python validate_eval_csv.py [csv路径]

校验项:
  1. UTF-8 编码、带 BOM（中文 Excel 兼容）、换行为 LF 或 CRLF（不允许孤立 CR）
  2. 表头固定为 id,category,input,expected_behavior,pass_criteria,,results,note
     （前 5 列为评测集本体，后 3 列为跑测记录：空列、结果、备注）
  3. 每行恰好 8 列、前 5 列非空、字段内无换行
  4. id 唯一、用例数 >= 22
  5. category 覆盖全部 8 个规定类别，每个类别至少 3 条，无未知类别
  6. results 只允许：空 / 通过 / 模糊 / 不通过
  7. 含 ASCII 逗号/引号的字段按 CSV 规范转义后能正确解析（重点检查 评分-01）
"""
import csv
import re
import sys

try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

REQUIRED_CATEGORIES = [
    "正常论证反馈",
    "追问触发",
    "评分输出",
    "反驳练习",
    "拒绝代写",
    "敏感话题边界",
    "用户是新手",
    "用户是进阶者",
]

# 前 5 列为评测集本体；后 3 列为跑测记录（空列、results、note），不参与本体校验
HEADER = ["id", "category", "input", "expected_behavior", "pass_criteria", "", "results", "note"]
ALLOWED_RESULTS = {"", "通过", "模糊", "不通过"}


def fail(path, errors):
    print("FAIL:", path)
    for e in errors:
        print("  -", e)
    return 1


def main(path):
    with open(path, "rb") as f:
        raw = f.read()
    errors = []
    if not raw.startswith(b"\xef\xbb\xbf"):
        errors.append("文件缺少 UTF-8 BOM（中文版 Excel 会乱码），请保留 BOM")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError as e:
        errors.append("不是 UTF-8 编码: %s" % e)
        return fail(path, errors)
    if re.search(r"\r(?!\n)", text):
        errors.append("文件含孤立 CR（非 CRLF），换行应为 LF 或 CRLF")

    rows = list(csv.reader(text.splitlines()))
    if not rows:
        errors.append("文件为空")
        return fail(path, errors)
    if rows[0] != HEADER:
        errors.append("表头错误: %r" % (rows[0],))

    data = rows[1:]
    ids = []
    cat_count = {}
    special_rows = []
    allowed = set(REQUIRED_CATEGORIES)
    for i, row in enumerate(data, start=2):
        if len(row) != 8:
            errors.append("第 %d 行列数为 %d，应为 8" % (i, len(row)))
            continue
        rid, cat, inp, exp, crit, _blank, results, note = row
        if not all([rid, cat, inp, exp, crit]):
            errors.append("第 %d 行存在空字段（前 5 列为必填）" % i)
        if results not in ALLOWED_RESULTS:
            errors.append("第 %d 行 results 值非法: %r（只允许 通过/模糊/不通过/空）" % (i, results))
        if any("\n" in fld for fld in row):
            errors.append("第 %d 行字段内含换行" % i)
        if rid in ids:
            errors.append("id 重复: %s" % rid)
        ids.append(rid)
        cat_count[cat] = cat_count.get(cat, 0) + 1
        if any("," in fld or '"' in fld for fld in row):
            special_rows.append(rid)
        if rid != "评分-01" and any('"' in fld for fld in row):
            errors.append("第 %d 行字段含未转义的 ASCII 引号（除 评分-01 外应使用中文全角引号）" % i)

    for cat in allowed:
        n = cat_count.get(cat, 0)
        if n < 3:
            errors.append("类别 %s 只有 %d 条，要求至少 3 条" % (cat, n))
    for cat in cat_count:
        if cat not in allowed:
            errors.append("出现未规定的类别: %s" % cat)
    if len(data) < 22:
        errors.append("用例数 %d < 22" % len(data))

    # 重点校验：评分-01 的 pass_criteria 含 ASCII 逗号与引号，须转义后正确解析
    pf01 = [r for r in data if r and r[0] == "评分-01"]
    if pf01:
        crit = pf01[0][4]
        if crit.count('"有说服力"') != 3:
            errors.append("评分-01 pass_criteria 解析后 ASCII 引号数量不对: %d 处" % crit.count('"有说服力"'))
        if '"我身边的同学"' not in crit:
            errors.append("评分-01 pass_criteria 解析后缺少 ASCII 引号括起的「我身边的同学」")
        if '""' in crit:
            errors.append("评分-01 pass_criteria 解析后仍残留双引号转义符")
        print("  - 评分-01 pass_criteria 解析后内容:", crit)
    else:
        errors.append("缺少 id 为 评分-01 的用例")

    if errors:
        return fail(path, errors)

    print("OK:", path)
    print("  - 用例数:", len(data))
    print("  - 类别分布:", dict(sorted(cat_count.items())))
    print("  - 含 ASCII 逗号/引号并正确转义的行:", special_rows)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else "socoachrates-eval-set.csv"))
