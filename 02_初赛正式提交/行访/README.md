# 行访　门店拜访与连锁售前助手

[打开行访](https://xingfang-visit.pages.dev/)　无需登录。工作台可新建拜访、查找客户、安排回访。演示中的发券、核销和订单均为模拟。

网络受限时，解压代码包，用电脑上的 Chrome 打开「行访_离线体验.html」。拜访、试算、陪练和导出可离线完成。使用千问需要联网。

## 从一位客户开始

| 入口 | 操作 | 可以带走的材料 |
| --- | --- | --- |
| 单店拜访 | 核对店主原话，演示发券和核销，约定谁来操作、何时回访。 | 拜访卡、试用安排和待办 |
| 连锁试点 | 运营选店并确定复购口径。IT 核对订单和会员编号能否匹配。 | 会议纪要、分工和试算明细 |
| 新人陪练 | 回答店主追问，修改门店排班，比较同一回答的点评。 | 练习记录、原话摘录和改进建议 |

在「导出材料」中选择「客户简版」供店主核对。工作纪要和快照供内部交接。换设备前导出「当前输入」可在另一个入口重新生成材料，历史和待办需单独保留。

## 换一组数据

点「导入」，选 `retest/retest.json`，按客户切换。要比较同一客户的前后结果，点「编辑记录」，修改原话，再点「保存并生成材料」。[复测说明](retest/复测说明.md)列出排班、同名门店和跨系统试算的核对步骤。

`data/public.json` 是原始输入。`deliverables/` 中的 01 至 03 为单店前后对照，04 和 05 为运营与 IT 材料，06 为新人练习，07 为人工复核清单。`snapshot_before_after.json` 保留两次输入和结果。

## 本机启动

使用 Python 3.9 或以上版本，无需额外安装依赖。解压后进入含 `server.py` 的目录，双击「启动行访.command」（macOS）或「启动行访.bat」（Windows），也可在终端执行下列命令。

```sh
python3 -B server.py --open
```

浏览器打开 [本机地址](http://127.0.0.1:8765/)。保留服务窗口，按 Ctrl+C 停止。Windows 也可使用 `py -3 -B server.py --open`。

## 可选的原话分析

在「分析设置」中填写个人 API Key，选择所属地区和模型，点「测试并连接」。打开客户后点「分析原话」，核对内容与接收方再发送。测试和分析可能计费。断开或刷新后需重新连接。日常拜访、试算和陪练可直接使用。

## 重新生成与检查

以下两行分别用原始记录和换数据样例生成材料，最后一行运行自动检查。自有输入可替换第二行的文件路径，输出请选新目录。

```sh
python3 -B generate_deliverables.py data/public.json output_public
python3 -B generate_deliverables.py retest/retest.json output_customers
python3 -B -m unittest discover -s tests -p 'test_*.py'
```

可选的浏览器检查需要 Node.js 和 Playwright。保持本机服务运行，执行 `node tests/journeys.cjs`。`node tests/advisor.cjs` 默认拦截外部请求，使用模拟回复。

## 重建网页版

将 Pyodide 0.27.7 的原始 npm 压缩包放在上一级的 `runtime` 目录。构建脚本校验文件后生成静态站点。运行库来源和许可证见 [NOTICE](web/NOTICE.txt)。

```sh
python3 -B web/build.py ../runtime/pyodide-0.27.7.tgz ../web-preview
python3 -m http.server 8766 --bind 127.0.0.1 --directory ../web-preview
```
