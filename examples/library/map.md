# 街角图书馆

读者选书后查询能否外借和借期。借阅结果取决于馆藏类别、会员等级与判断顺序。

## 业务主流程

1. 选择馆藏
2. 判断借期
3. 登记借出
4. 办理归还

## 模块与覆盖

覆盖仅限当前已识别问题清单。新增发现的问题会扩充分母。

### 选书（catalog）

提供馆藏类别。可检索条件尚待盘点。

**范围未知**（0/未知）

尚无已识别问题清单。

入口

- 馆藏检索

### 借阅（loan）

按馆藏类别与会员等级计算借期，借出时另行核对在借数量。

**部分梳理**（1/2）

- 这本书可以外借多久？（loan.duration） · 规则 library.loan.duration
- 最多可以同时借几本书？（loan.quota） · 未关联规则

入口

- lending.py · offer

### 服务台（desk）

工作人员代查相同的借期规则。

**约定范围已梳理**（1/1）

- 服务台代查时告知几天借期？（desk.duration） · 规则 library.loan.duration

入口

- lending.py · desk\_offer

### 归还（return）

接收还书并判断是否逾期。

**未梳理**（0/1）

- 如何判断逾期？（return.late） · 未关联规则

入口

- 归还登记

## 规则引用

- 这本书可以外借多久？（library.loan.duration）
  - 清单关联：loan / loan.duration、desk / desk.duration

## 未入清单规则

无。

## 源码关联

仅核对已声明文件和关联。未登记的新判断、调用方和已移除标记仍需人工复查。

- library.loan.duration · 参数 · STANDARD\_DAYS（lending.py 第 4 行，源码标记）
- library.loan.duration · 参数 · PREMIUM\_DAYS（lending.py 第 6 行，源码标记）
- library.loan.duration · 实现 · offer（lending.py 第 10 行，源码标记）
- library.loan.duration · 实现 · desk\_offer（lending.py 第 17 行，外部引用）
- library.loan.duration · 测试 · LoanTests.test\_terms（test\_lending.py 第 12 行，源码标记）
