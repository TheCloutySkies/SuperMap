/**
 * Batman Mode's Reports desk: the report editor, the owner's inbox and
 * moderation in one place, using the same stores the Account workspace used.
 */
import { useSuperMapAccount } from '../accounts/SuperMapAccounts'
import { REPORT_OWNER_EMAIL } from '../accounts/menuCatalog'
import ReportMakerView from '../../components/ReportMakerView'
import { subscribeReports, markReportReviewed } from '../accounts/socialData'
import ModerationPanel from '../accounts/ModerationPanel'
import { useEffect, useState } from 'react'

export default function ReportsPanelView() {
  const { user } = useSuperMapAccount()
  const isOwner = String(user?.email || '').toLowerCase() === REPORT_OWNER_EMAIL
  const [reports, setReports] = useState([])

  useEffect(() => subscribeReports(setReports), [])

  return (
    <section className="bm-reports reports-surface">
      <ReportMakerView />
      {isOwner ? (
        <>
          <div className="xp-pane">
            <h3 className="xp-pane-title">Reports inbox</h3>
            {reports.length ? (
              <ul className="xp-list">
                {reports.slice(0, 40).map((report) => (
                  <li key={report.id}>
                    <span className="xp-list-main">
                      <span className="xp-list-title">{report.title || report.type || 'Report'}</span>
                      <span className="xp-list-desc">{report.reason || report.detail || ''}</span>
                    </span>
                    {!report.reviewed ? (
                      <button type="button" onClick={() => markReportReviewed(report.id)}>Mark reviewed</button>
                    ) : <span className="xp-list-desc">Reviewed</span>}
                  </li>
                ))}
              </ul>
            ) : <p className="xp-list-desc">No reports have come in.</p>}
          </div>
          <ModerationPanel />
        </>
      ) : null}
    </section>
  )
}
