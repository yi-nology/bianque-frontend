// 信封（ekit 中间件 SuccessResp/Fail 的统一包裹）——唯一手写件：Envelope 是中间件层
// 概念，IDL 不覆盖；批次一百六十五补 trace_id 对齐 wire 实际形态。
// 批A4 契约现代化（后端 a33ffa63）：补 error_code 机器可读业务码——错误信封
// {code, error_code, data, message, trace_id}（SESSION_NOT_FOUND/APPROVAL_* 等）。
// 注意 CANCEL_ACCEPTED 是 code=0 的**成功**信封（HTTP 200 非错误）：受理类语义
// 走 error_code 标注而非错误码，data 照常携带业务负载（如 accepted:true）。
export interface Envelope<T> {
  code: number;
  error_code?: string;
  message: string;
  data: T;
  trace_id?: string;
}
