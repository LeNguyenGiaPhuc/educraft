import { useEffect, useId, useState } from 'react'
import { useAuth } from '../contexts/useAuth.js'
import { aiUsageMetrics, mapAiUsage } from '../data/adminDashboard.js'
import { aiUsageService } from '../services/aiUsageService.js'
import { canAccessRole, ROLES } from '../services/authService.js'
import '../styles/admin-ai-usage.css'

export function AiUsageContent({ state }) {
  const headingId = useId()
  const usage = mapAiUsage(state.data)
  return (
    <section className="admin-panel ar-ai-usage" aria-labelledby={headingId}>
      <div className="admin-panel-heading"><div>
        <h2 id={headingId}>Sử dụng AI</h2>
        <p>Thống kê từ log đã lưu, tính theo từng lượt gọi AI.</p>
      </div></div>
      {state.status === 'loading' && <p role="status">Đang tải thống kê AI...</p>}
      {state.status === 'error' && <p role="alert">{state.message}</p>}
      {state.status === 'success' && <>
        {usage.total === 0 && <p>Chưa có lượt gọi AI trong log đã lưu.</p>}
        <dl className="ar-ai-ledger">
          {aiUsageMetrics(state.data).map((metric) => (
            <div key={metric.label}><dt>{metric.label}</dt><dd>{metric.value}</dd></div>
          ))}
        </dl>
        <p>Chi phí trung bình trên {usage.priced ?? 'chưa xác định'} lượt có giá;
          {' '}{usage.unpriced ?? 'chưa xác định'} lượt chưa có giá. Chi phí máy chạy AI local chưa được đo.</p>
        {state.data.pricing && <p>Chi phí là ước tính theo giá đã cấu hình cho {state.data.pricing.model}:
          {' '}đầu vào {state.data.pricing.input_usd_per_1m_tokens} USD / 1 triệu token,
          {' '}đầu ra {state.data.pricing.output_usd_per_1m_tokens} USD / 1 triệu token.
          {state.data.pricing.effective_date && <> Mốc giá: {state.data.pricing.effective_date}.</>}
          {' '}Đây không phải hóa đơn của nhà cung cấp.</p>}
      </>}
    </section>
  )
}

export default function AdminAiUsagePanel() {
  const { user } = useAuth()
  const allowed = canAccessRole(user, [ROLES.ADMIN])
  const [state, setState] = useState({ status: 'loading' })
  const [filters, setFilters] = useState({ from: '', to: '', model: '', provider: '' })
  const [applied, setApplied] = useState({})
  const [options, setOptions] = useState({ models: [], providers: [] })
  const [optionsError, setOptionsError] = useState(false)
  useEffect(() => {
    if (!allowed) return
    let active = true
    aiUsageService.getFilterOptions().then(data => { if (active) { setOptions(data); setOptionsError(false) } })
      .catch(() => { if (active) setOptionsError(true) })
    return () => { active = false }
  }, [allowed])
  useEffect(() => {
    if (!allowed) return
    let active = true
    aiUsageService.getSummary(applied)
      .then((data) => { if (active) setState({ status: 'success', data }) })
      .catch((error) => {
        if (active) setState({ status: 'error', message: error?.message ?? 'Không thể tải thống kê AI.' })
      })
    return () => { active = false }
  }, [allowed, applied])
  return allowed ? <>
    <form className="admin-ai-usage-filters" onSubmit={event => { event.preventDefault(); setApplied({ ...filters }); setState({ status: 'loading' }) }}>
      <label>Từ ngày <input type="date" value={filters.from} onChange={event => setFilters(current => ({ ...current, from: event.target.value }))} /></label>
      <label>Đến ngày <input type="date" value={filters.to} onChange={event => setFilters(current => ({ ...current, to: event.target.value }))} /></label>
      <label>Model <select value={filters.model} onChange={event => setFilters(current => ({ ...current, model: event.target.value }))}>
        <option value="">Tất cả model</option>
        {(options.models ?? []).map(value => <option key={value} value={value}>{value}</option>)}
      </select></label>
      <label>Provider <select value={filters.provider} onChange={event => setFilters(current => ({ ...current, provider: event.target.value }))}>
        <option value="">Tất cả provider</option>
        {(options.providers ?? []).map(value => <option key={value} value={value}>{value}</option>)}
      </select></label>
      <button type="submit">Lọc thống kê</button>
      <button type="button" onClick={() => { setFilters({ from: '', to: '', model: '', provider: '' }); setApplied({}); setState({ status: 'loading' }) }}>Đặt lại</button>
    </form>
    {optionsError && <p role="alert">Không thể tải danh sách model và provider. Vui lòng thử lại sau.</p>}
    <AiUsageContent state={state} />
  </> : null
}
